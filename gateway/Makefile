# AgentPlus Gate — gateway agent build
#
# Everything is static (CGO_ENABLED=0) so a single binary runs on any Linux
# distribution without matching libc versions.

BINARY      := agentplus-gate-agent
VERSION     ?= $(shell git describe --tags --always --dirty 2>/dev/null || echo 0.2.0-dev)
LDFLAGS     := -s -w -X 'github.com/skiblackk/AgentPlusGate/gateway/internal/agent.Version=$(VERSION)'
GOFLAGS     ?=

.PHONY: all build linux test vet fmt check clean dist

all: check build

build:
	CGO_ENABLED=0 go build -trimpath -ldflags "$(LDFLAGS)" -o $(BINARY) ./cmd/agentplus-gate-agent

fmt:
	gofmt -w ./cmd ./internal

vet:
	go vet ./...

# The full gate: formatting, vetting and the test suite. CI runs exactly this.
check: vet
	@test -z "$$(gofmt -l ./cmd ./internal)" || { echo "gofmt needed:"; gofmt -l ./cmd ./internal; exit 1; }
	go test ./...

test:
	go test ./...

# Cross-compiled release binaries. Phase 3 pins releases to a dedicated host.
dist:
	@mkdir -p dist
	for target in linux/amd64 linux/arm64 linux/arm; do \
	  os=$${target%/*}; arch=$${target#*/}; \
	  echo "building $$os/$$arch"; \
	  CGO_ENABLED=0 GOOS=$$os GOARCH=$$arch go build -trimpath \
	    -ldflags "$(LDFLAGS)" -o dist/$(BINARY)-$$os-$$arch ./cmd/agentplus-gate-agent; \
	done
	@cd dist && sha256sum $(BINARY)-* > SHA256SUMS && cat SHA256SUMS

clean:
	rm -rf $(BINARY) dist
