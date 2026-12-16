package storage

import (
	"bytes"
	"os"
	"path/filepath"
	"testing"
)

func TestTornTail(t *testing.T) {
	a := entry{"a", "\x00\xff", 10, false}
	b := encode(entry{key: "b", deleted: true})
	p := filepath.Join(t.TempDir(), "tail")
	for i := range len(b) {
		f, err := os.Create(p)
		if err != nil {
			t.Fatal(err)
		}
		first := encode(a)
		if _, err = f.Write(append(first, b[:i]...)); err != nil {
			t.Fatal(err)
		}
		f.Seek(0, 0)
		var m mem
		if err = replay(f, &m, true); err != nil {
			t.Fatal(i, err)
		}
		s, err := f.Stat()
		f.Close()
		if e, ok := m.get("a"); err != nil || !ok || e != a || s.Size() != int64(len(first)) {
			t.Fatal(i)
		}
	}
}
func TestCorruption(t *testing.T) {
	b := encode(entry{key: "x", value: "one"})
	for i := range b {
		b[i] ^= 1
		if _, _, err := decode(bytes.NewReader(b)); err != ErrCorrupt {
			t.Fatal(i, err)
		}
		b[i] ^= 1
	}
}
func FuzzFrame(f *testing.F) {
	f.Add(encode(entry{key: "a"}))
	f.Fuzz(func(t *testing.T, b []byte) {
		e, n, err := decode(bytes.NewReader(b))
		if err == nil && !bytes.Equal(encode(e), b[:n]) {
			t.Fatal("round trip")
		}
	})
}
