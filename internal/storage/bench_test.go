package storage

import (
	"fmt"
	"strings"
	"testing"
)

func BenchmarkEngine(b *testing.B) {
	for _, mode := range []string{"get", "sync", "async", "mixed90"} {
		b.Run(mode, func(b *testing.B) {
			cfg := DefaultConfig(b.TempDir())
			cfg.Async = mode == "async"
			db := openDB(b, cfg)
			val := strings.Repeat("v", 128)
			keys := make([]string, 1024)
			for i := range keys {
				keys[i] = fmt.Sprintf("key-%04d", i)
				check(b, db.Put(keys[i], val, 0))
			}
			b.ReportAllocs()
			b.ResetTimer()
			for i := 0; i < b.N; i++ {
				k := keys[i%len(keys)]
				if mode == "get" || mode == "mixed90" && i%10 != 0 {
					if got, ok, err := db.Get(k); err != nil || !ok || got != val {
						b.Fatal(k, err)
					}
				} else if err := db.Put(k, val, 0); err != nil {
					b.Fatal(err)
				}
			}
			b.StopTimer()
			check(b, db.Close())
		})
	}
}
