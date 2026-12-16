package storage

import (
	"encoding/binary"
	"errors"
	"hash/crc32"
	"io"
	"os"
)

const MaxKey = 4096
const MaxValue = 4 << 20
const maxPayload = MaxKey + MaxValue + 13

var le = binary.LittleEndian
var castagnoli = crc32.MakeTable(crc32.Castagnoli)
var ErrCorrupt = errors.New("invalid RangeCairn record")

func crc(b []byte) uint32 { return crc32.Checksum(b, castagnoli) }

// Each frame is independently verifiable, including its length.
func encode(e entry) []byte {
	b := make([]byte, 29+len(e.key)+len(e.value))
	copy(b, "RC01")
	le.PutUint32(b[4:], uint32(len(b)-16))
	le.PutUint32(b[8:], crc(b[:8]))
	if e.deleted {
		b[16] = 1
	}
	le.PutUint64(b[17:], uint64(e.expires))
	le.PutUint32(b[25:], uint32(len(e.key)))
	copy(b[29:], e.key)
	copy(b[29+len(e.key):], e.value)
	le.PutUint32(b[12:], crc(b[16:]))
	return b
}
func decode(r io.Reader) (entry, int, error) {
	var h [16]byte
	if _, err := io.ReadFull(r, h[:]); err != nil {
		return entry{}, 0, err
	}
	size := le.Uint32(h[4:])
	if string(h[:4]) != "RC01" || crc(h[:8]) != le.Uint32(h[8:]) || size < 14 || size > maxPayload {
		return entry{}, 0, ErrCorrupt
	}
	b := make([]byte, size)
	if _, err := io.ReadFull(r, b); err != nil {
		if err == io.EOF {
			err = io.ErrUnexpectedEOF
		}
		return entry{}, 0, err
	}
	k := le.Uint32(b[9:])
	if crc(b) != le.Uint32(h[12:]) || b[0] > 1 || k == 0 || k > MaxKey || k > size-13 || size-13-k > MaxValue {
		return entry{}, 0, ErrCorrupt
	}
	return entry{string(b[13 : 13+k]), string(b[13+k:]), int64(le.Uint64(b[1:])), b[0] == 1}, 16 + int(size), nil
}

func replay(f *os.File, m *mem, active bool) error {
	var offset int64
	for {
		e, n, err := decode(f)
		switch err {
		case io.EOF:
			return nil
		case io.ErrUnexpectedEOF:
			if !active {
				return ErrCorrupt
			}
			if err = f.Truncate(offset); err != nil {
				return err
			}
			return f.Sync()
		case nil:
			m.put(e)
			offset += int64(n)
		default:
			return err
		}
	}
}
