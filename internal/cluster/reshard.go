package cluster

import (
	"errors"
	"fmt"
	"os"
	"path/filepath"
	"strconv"

	"google.golang.org/protobuf/proto"
	"rivetkv/internal/wire"
)

// Reshard copies an offline, converged cluster to a fresh identity. Each
// source path corresponds to a voter in the original peer list, in order.
// No source file is changed and no destination directory is reused.
func Reshard(c Config, dirs []string, newName string, count uint32, dest string) error {
	c.ID = 1
	if err := c.validate(); err != nil {
		return err
	}
	if len(dirs) != len(c.Peers) || newName == c.Name || newName == "" || count == 0 || count > 32 || dest == "" {
		return errors.New("supply every voter path, a new name, 1..32 groups and a fresh destination")
	}
	for _, dir := range dirs {
		d, err := lockDir(dir)
		if err != nil {
			return fmt.Errorf("lock offline source: %w", err)
		}
		defer d.Close()
	}
	shards := make([]*wire.Snapshot, count)
	ids := make([]map[string]bool, count)
	for i := range shards {
		shards[i] = &wire.Snapshot{Index: 1, Term: 1}
		ids[i] = map[string]bool{}
	}
	for id := range c.Groups {
		var agreed *wire.Snapshot
		for j, dir := range dirs {
			s, err := load(statePath(dir, id), c.identity(), uint32(j+1), id)
			if err != nil {
				return err
			}
			if s.Commit != last(s) {
				return fmt.Errorf("group %d has uncommitted entries", id)
			}
			snap := checkpoint(s)
			if agreed != nil && !proto.Equal(snap, agreed) {
				return fmt.Errorf("group %d has divergent replicas", id)
			}
			agreed = snap
		}
		for _, m := range agreed.Rows {
			i := shard(m.Key, count)
			shards[i].Rows = append(shards[i].Rows, m)
		}
		for _, r := range agreed.Receipts {
			i := shard(r.Key, count)
			if ids[i][r.Id] {
				return fmt.Errorf("request IDs collide in new group %d", i)
			}
			ids[i][r.Id] = true
			shards[i].Receipts = append(shards[i].Receipts, r)
		}
	}
	c.Name = newName
	c.Groups = count
	// Reserve a new target with exclusive mkdir.
	// Only COMPLETE indicates the entire set was synced successfully.
	if err := os.Mkdir(dest, 0700); err != nil {
		return err
	}
	for j := range dirs {
		dir := filepath.Join(dest, strconv.Itoa(j+1))
		if err := os.Mkdir(dir, 0700); err != nil {
			return err
		}
		for id, snap := range shards {
			s := &wire.State{Cluster: c.identity(), Node: uint32(j + 1), Group: uint32(id), Term: 1, Commit: 1, Base: snap}
			if err := save(statePath(dir, uint32(id)), s); err != nil {
				return err
			}
		}
	}
	if err := syncDir(dest); err != nil {
		return err
	}
	marker, err := os.Create(filepath.Join(dest, "COMPLETE"))
	if err != nil {
		return err
	}
	if err = errors.Join(marker.Sync(), marker.Close()); err != nil {
		return err
	}
	if err = syncDir(dest); err != nil {
		return err
	}
	return syncDir(filepath.Dir(dest))
}
