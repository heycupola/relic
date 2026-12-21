.PHONY: build test vet fmt

build:
	go build -o terraform-provider-relic .

test:
	go test ./...

vet:
	go vet ./...

fmt:
	gofmt -w .
