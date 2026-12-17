// Command reshard redistributes a stopped cluster across new Raft groups.
package main

import (
	"flag"
	"fmt"
	"os"
	"strings"

	"rivetkv/internal/cluster"
)

func main() {
	name := flag.String("cluster", "", "current cluster name")
	peers := flag.String("peers", "", "original ordered gRPC addresses")
	dirs := flag.String("sources", "", "comma-separated offline voter directories in ID order")
	groups := flag.Uint("groups", 1, "current group count")
	dest := flag.String("out", "", "new destination directory")
	target := flag.String("new-cluster", "", "fresh cluster name")
	count := flag.Uint("new-groups", 0, "target number of groups")
	flag.Parse()
	cfg := cluster.Config{Name: *name, Peers: strings.Split(*peers, ","), Groups: uint32(*groups), SnapshotEvery: 64}
	if *groups > 32 || *count > 32 {
		flag.Usage()
		os.Exit(2)
	}
	if err := cluster.Reshard(cfg, strings.Split(*dirs, ","), *target, uint32(*count), *dest); err != nil {
		fmt.Fprintln(os.Stderr, err)
		os.Exit(1)
	}
	fmt.Println("Offline copy complete. Start the new cluster using the numbered destination directories.")
}
