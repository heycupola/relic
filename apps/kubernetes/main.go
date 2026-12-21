package main

import (
	"context"
	"errors"
	"fmt"
	"log/slog"
	"net/http"
	"net/url"
	"os"
	"os/signal"
	"strings"
	"syscall"
	"time"
)

const defaultRelicAPIURL = "https://strong-viper-562.convex.site"

type config struct {
	listenAddr   string
	relicAPIURL  string
	apiTimeout   time.Duration
	serviceToken tokenSource
	oidcToken    tokenSource
}

func loadConfig() (config, error) {
	cfg := config{
		listenAddr:  envOr("LISTEN_ADDR", ":8080"),
		relicAPIURL: strings.TrimRight(envOr("RELIC_API_URL", defaultRelicAPIURL), "/"),
		apiTimeout:  15 * time.Second,
		serviceToken: tokenSource{
			value: os.Getenv("RELIC_SERVICE_TOKEN"),
			file:  os.Getenv("RELIC_SERVICE_TOKEN_FILE"),
		},
		oidcToken: tokenSource{
			value: os.Getenv("RELIC_OIDC_TOKEN"),
			file:  os.Getenv("RELIC_OIDC_TOKEN_FILE"),
		},
	}

	if !cfg.serviceToken.configured() {
		return config{}, errors.New("RELIC_SERVICE_TOKEN or RELIC_SERVICE_TOKEN_FILE is required")
	}

	parsed, err := url.Parse(cfg.relicAPIURL)
	if err != nil || parsed.Host == "" || (parsed.Scheme != "http" && parsed.Scheme != "https") {
		return config{}, errors.New("RELIC_API_URL must be an absolute http(s) URL")
	}

	if raw := os.Getenv("RELIC_API_TIMEOUT"); raw != "" {
		timeout, err := time.ParseDuration(raw)
		if err != nil || timeout <= 0 {
			return config{}, fmt.Errorf("RELIC_API_TIMEOUT must be a positive duration, got %q", raw)
		}
		cfg.apiTimeout = timeout
	}

	return cfg, nil
}

func envOr(name, fallback string) string {
	if value := os.Getenv(name); value != "" {
		return value
	}
	return fallback
}

func main() {
	logger := slog.New(slog.NewJSONHandler(os.Stdout, &slog.HandlerOptions{Level: slog.LevelInfo}))

	cfg, err := loadConfig()
	if err != nil {
		logger.Error("invalid configuration", "error", err.Error())
		os.Exit(1)
	}

	client := newRelicClient(
		cfg.relicAPIURL,
		cfg.serviceToken,
		cfg.oidcToken,
		&http.Client{Timeout: cfg.apiTimeout},
	)
	server := &http.Server{
		Addr:              cfg.listenAddr,
		Handler:           newHandler(logger, client),
		ReadHeaderTimeout: 5 * time.Second,
		ReadTimeout:       15 * time.Second,
		WriteTimeout:      30 * time.Second,
		IdleTimeout:       120 * time.Second,
	}

	ctx, stop := signal.NotifyContext(context.Background(), os.Interrupt, syscall.SIGTERM)
	defer stop()

	errCh := make(chan error, 1)
	go func() {
		logger.Info(
			"starting relic-kubernetes provider",
			"listen_addr", cfg.listenAddr,
			"relic_api_url", cfg.relicAPIURL,
			"oidc_token_configured", cfg.oidcToken.configured(),
		)
		if err := server.ListenAndServe(); err != nil && !errors.Is(err, http.ErrServerClosed) {
			errCh <- err
		}
	}()

	select {
	case <-ctx.Done():
		logger.Info("shutting down relic-kubernetes provider")
	case err := <-errCh:
		logger.Error("server failed", "error", err.Error())
		os.Exit(1)
	}

	shutdownCtx, cancel := context.WithTimeout(context.Background(), 10*time.Second)
	defer cancel()
	if err := server.Shutdown(shutdownCtx); err != nil {
		logger.Error("graceful shutdown failed", "error", err.Error())
		os.Exit(1)
	}
}
