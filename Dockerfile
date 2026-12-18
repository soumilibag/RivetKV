FROM golang:1.26-alpine AS build
WORKDIR /src
COPY go.mod go.sum ./
RUN go mod download
COPY cmd ./cmd
COPY internal ./internal
RUN CGO_ENABLED=0 go build -trimpath -o /out/server ./cmd/rivetkv && \
    CGO_ENABLED=0 go build -trimpath -o /out/rivetctl ./cmd/rivetctl && \
    mkdir /out/data && chown 65532:65532 /out/data

FROM alpine:3.23 AS lab
RUN apk add --no-cache iproute2 iptables
COPY --from=build /out/ /
USER 65532:65532
ENTRYPOINT ["/server","-listen",":8080","-data","/data"]

FROM scratch AS normal
COPY --from=build /out/ /
USER 65532:65532
ENTRYPOINT ["/server","-listen",":8080","-data","/data"]
