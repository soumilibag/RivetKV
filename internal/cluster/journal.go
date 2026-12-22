package cluster

import (
	"bytes"
	"crypto/sha256"
	"encoding/binary"
	"errors"
	"os"
	"path/filepath"
	"slices"

	"google.golang.org/protobuf/proto"
	"rivetkv/internal/wire"
)

// One generation per group: magic, one full checkpoint, then suffix edits.
// The first frame always contains Base. Each delta contains the retained
// absolute index followed by a State with hard state and replacement entries.
// The digest binds a frame to its predecessor, including the initial identity.
const journalMagic = "RIVETJ01"
const frameHeader = 8

type journal struct {
	size         int64
	digest       [sha256.Size]byte
	base         *wire.Snapshot
	entries      []*wire.Entry
	term, commit uint64
	vote         uint32
}

func (j *journal) remember(s *wire.State) {
	j.base, j.term, j.vote, j.commit = s.Base, s.Term, s.Vote, s.Commit
	// Entries are immutable, but follower conflict repair reuses the backing array.
	j.entries = slices.Clone(s.Entries)
}

func checksum(prev [32]byte, data []byte) (sum [32]byte) {
	h := sha256.New()
	h.Write(prev[:])
	h.Write(data)
	h.Sum(sum[:0])
	return
}

func frame(prev [32]byte, payload []byte) ([]byte, [32]byte) {
	n := uint32(len(payload))
	b := make([]byte, frameHeader, frameHeader+len(payload)+sha256.Size)
	binary.BigEndian.PutUint32(b, n)
	binary.BigEndian.PutUint32(b[4:], ^n)
	b = append(b, payload...)
	sum := checksum(prev, b)
	return append(b, sum[:]...), sum
}

func save(path string, s *wire.State) error {
	return new(journal).persist(path, s)
}

// Called under the group lock. A failure faults the voter before any reply.
// A partial append must never be followed by another append in this process.
func (j *journal) persist(path string, s *wire.State) error {
	if s.Base == nil || s.Base.Index > s.Commit || s.Commit > last(s) {
		return errState
	}
	if proto.Size(s) > maxState {
		return errors.New("raft group exceeds 48 MiB lab limit")
	}
	if j.base != nil && (s.Term < j.term || s.Commit < j.commit || (s.Term == j.term && j.vote != 0 && s.Vote != j.vote)) {
		return errState
	}
	if j.base != s.Base {
		return j.replace(path, s)
	}
	keep := 0
	for keep < len(j.entries) && keep < len(s.Entries) && j.entries[keep] == s.Entries[keep] {
		keep++
	}
	prefix := s.Base.Index + uint64(keep)
	if prefix < j.commit {
		return errState
	}
	if keep == len(j.entries) && keep == len(s.Entries) && s.Commit == j.commit && s.Term == j.term && s.Vote == j.vote {
		return nil
	}
	delta := &wire.State{Term: s.Term, Vote: s.Vote, Commit: s.Commit, Entries: s.Entries[keep:]}
	payload, err := proto.MarshalOptions{}.MarshalAppend(binary.BigEndian.AppendUint64(nil, prefix), delta)
	if err != nil {
		return err
	}
	b, sum := frame(j.digest, payload)
	// Bound election-only growth even if no commands ever commit.
	if j.size+int64(len(b)) > 2*maxState {
		return j.replace(path, s)
	}
	f, err := os.OpenFile(path, os.O_WRONLY|os.O_APPEND, 0)
	if err != nil {
		return err
	}
	info, err := f.Stat()
	if err == nil && info.Size() != j.size {
		err = errState
	}
	if err == nil {
		_, err = f.Write(b)
	}
	if err == nil {
		err = f.Sync()
	}
	if err = errors.Join(err, f.Close()); err != nil {
		return err
	}
	j.size += int64(len(b))
	j.digest = sum
	j.remember(s)
	return nil
}

// Atomic rename means a crash during rotation leaves either complete generation.
func (j *journal) replace(path string, s *wire.State) error {
	payload, err := proto.Marshal(s)
	if err != nil {
		return err
	}
	b, sum := frame([32]byte{}, payload)
	f, err := os.OpenFile(path+".tmp", os.O_TRUNC|os.O_CREATE|os.O_WRONLY, 0600)
	if err != nil {
		return err
	}
	if _, err = f.WriteString(journalMagic); err == nil {
		_, err = f.Write(b)
	}
	if err == nil {
		err = f.Sync()
	}
	if err = errors.Join(err, f.Close()); err != nil {
		return err
	}
	if err = os.Rename(path+".tmp", path); err != nil {
		return err
	}
	if err = syncDir(filepath.Dir(path)); err != nil {
		return err
	}
	j.size = int64(len(journalMagic) + len(b))
	j.digest = sum
	j.remember(s)
	return nil
}

func load(path, cluster string, node, group uint32) (*wire.State, error) {
	s, _, err := readJournal(path, cluster, node, group)
	return s, err
}

// A SIGKILL can leave a complete write in the kernel cache before fsync,
// or a visible rename before the parent directory is synced. Seal both
// before this voter can acknowledge a matching prefix without writing.
func openJournal(path, cluster string, node, group uint32) (*wire.State, journal, error) {
	s, j, err := readJournal(path, cluster, node, group)
	if err != nil {
		return nil, journal{}, err
	}
	f, err := os.OpenFile(path, os.O_RDWR, 0)
	if err != nil {
		return nil, journal{}, err
	}
	if err = errors.Join(f.Sync(), f.Close()); err != nil {
		return nil, journal{}, err
	}
	if err = syncDir(filepath.Dir(path)); err != nil {
		return nil, journal{}, err
	}
	return s, j, nil
}

func readJournal(path, cluster string, node, group uint32) (*wire.State, journal, error) {
	info, err := os.Stat(path)
	if err != nil {
		return nil, journal{}, err
	}
	if info.Size() > 2*maxState {
		return nil, journal{}, errState
	}
	b, err := os.ReadFile(path)
	if err != nil {
		return nil, journal{}, err
	}
	s, j, err := decodeJournal(b)
	if err != nil || s.Base == nil || s.Cluster != cluster || s.Node != node || s.Group != group || s.Base.Index > s.Commit || s.Commit > last(s) || proto.Size(s) > maxState {
		return nil, journal{}, errState
	}
	return s, j, nil
}

func decodeJournal(b []byte) (*wire.State, journal, error) {
	s := new(wire.State)
	if !bytes.HasPrefix(b, []byte(journalMagic)) {
		// Legacy protobuf + SHA-256. Upgrade atomically on the next durable change.
		n := len(b) - sha256.Size
		if n < 0 || n > maxState {
			return nil, journal{}, errState
		}
		sum := sha256.Sum256(b[:n])
		if !bytes.Equal(sum[:], b[n:]) || proto.Unmarshal(b[:n], s) != nil {
			return nil, journal{}, errState
		}
		return s, journal{}, nil
	}
	j := journal{size: int64(len(b))}
	b = b[len(journalMagic):]
	for len(b) >= frameHeader {
		size := binary.BigEndian.Uint32(b)
		if size > maxState+8 || size != ^binary.BigEndian.Uint32(b[4:]) {
			return nil, journal{}, errState
		}
		end := frameHeader + int(size)
		if len(b) < end+sha256.Size {
			break
		}
		sum := checksum(j.digest, b[:end])
		if !bytes.Equal(sum[:], b[end:end+sha256.Size]) {
			return nil, journal{}, errState
		}
		payload := b[frameHeader:end]
		if s.Base == nil {
			if proto.Unmarshal(payload, s) != nil || s.Base == nil || s.Base.Index > s.Commit || s.Commit > last(s) {
				return nil, journal{}, errState
			}
		} else if !applyDelta(s, payload) {
			return nil, journal{}, errState
		}
		j.digest = sum
		b = b[end+sha256.Size:]
	}
	if s.Base == nil {
		return nil, journal{}, errState
	}
	if len(b) > 0 {
		// Only incomplete final deltas are recoverable. Force replacement on the
		// next write instead of mutating a source during offline resharding.
		return s, journal{}, nil
	}
	j.remember(s)
	return s, j, nil
}

func applyDelta(s *wire.State, p []byte) bool {
	if len(p) < 8 {
		return false
	}
	keep := binary.BigEndian.Uint64(p)
	d := new(wire.State)
	if proto.Unmarshal(p[8:], d) != nil || d.Base != nil || d.Cluster != "" || d.Node != 0 || d.Group != 0 || keep < s.Commit || keep > last(s) || d.Term < s.Term || (d.Term == s.Term && s.Vote != 0 && d.Vote != s.Vote) || d.Commit < s.Commit || d.Commit > keep+uint64(len(d.Entries)) {
		return false
	}
	s.Term, s.Vote, s.Commit = d.Term, d.Vote, d.Commit
	s.Entries = append(s.Entries[:keep-s.Base.Index], d.Entries...)
	return true
}
