package provider

import (
	"context"
	"testing"

	"github.com/hashicorp/terraform-plugin-framework/datasource"
	datasourceSchema "github.com/hashicorp/terraform-plugin-framework/datasource/schema"
	"github.com/hashicorp/terraform-plugin-framework/provider"
	providerSchema "github.com/hashicorp/terraform-plugin-framework/provider/schema"
)

func TestProviderMetadata(t *testing.T) {
	p := New("1.2.3")()

	var resp provider.MetadataResponse
	p.Metadata(context.Background(), provider.MetadataRequest{}, &resp)

	if resp.TypeName != "relic" {
		t.Fatalf("TypeName = %q, want relic", resp.TypeName)
	}
	if resp.Version != "1.2.3" {
		t.Fatalf("Version = %q, want 1.2.3", resp.Version)
	}
}

func TestProviderSchema(t *testing.T) {
	p := New("test")()

	var resp provider.SchemaResponse
	p.Schema(context.Background(), provider.SchemaRequest{}, &resp)
	if resp.Diagnostics.HasError() {
		t.Fatalf("provider schema diagnostics: %v", resp.Diagnostics)
	}

	token, ok := resp.Schema.Attributes["token"].(providerSchema.StringAttribute)
	if !ok {
		t.Fatal("token attribute is not a string attribute")
	}
	if !token.Optional || !token.Sensitive {
		t.Errorf("token optional=%v sensitive=%v, want optional and sensitive", token.Optional, token.Sensitive)
	}

	endpoint, ok := resp.Schema.Attributes["endpoint"].(providerSchema.StringAttribute)
	if !ok {
		t.Fatal("endpoint attribute is not a string attribute")
	}
	if !endpoint.Optional || endpoint.Sensitive {
		t.Errorf("endpoint optional=%v sensitive=%v, want optional and not sensitive", endpoint.Optional, endpoint.Sensitive)
	}

	oidcToken, ok := resp.Schema.Attributes["oidc_token"].(providerSchema.StringAttribute)
	if !ok {
		t.Fatal("oidc_token attribute is not a string attribute")
	}
	if !oidcToken.Optional || !oidcToken.Sensitive {
		t.Errorf("oidc_token optional=%v sensitive=%v, want optional and sensitive", oidcToken.Optional, oidcToken.Sensitive)
	}

	if got := len(p.DataSources(context.Background())); got != 1 {
		t.Errorf("data sources = %d, want 1", got)
	}
	if got := len(p.Resources(context.Background())); got != 0 {
		t.Errorf("resources = %d, want 0 (read-only provider)", got)
	}
}

func TestSecretsDataSourceSchema(t *testing.T) {
	ds := NewSecretsDataSource()

	var meta datasource.MetadataResponse
	ds.Metadata(context.Background(), datasource.MetadataRequest{ProviderTypeName: "relic"}, &meta)
	if meta.TypeName != "relic_secrets" {
		t.Fatalf("TypeName = %q, want relic_secrets", meta.TypeName)
	}

	var resp datasource.SchemaResponse
	ds.Schema(context.Background(), datasource.SchemaRequest{}, &resp)
	if resp.Diagnostics.HasError() {
		t.Fatalf("data source schema diagnostics: %v", resp.Diagnostics)
	}

	secrets, ok := resp.Schema.Attributes["secrets"].(datasourceSchema.MapAttribute)
	if !ok {
		t.Fatal("secrets attribute is not a map attribute")
	}
	if !secrets.Computed || !secrets.Sensitive {
		t.Errorf("secrets computed=%v sensitive=%v, want computed and sensitive", secrets.Computed, secrets.Sensitive)
	}

	for _, name := range []string{"environment", "folder", "scope"} {
		attr, ok := resp.Schema.Attributes[name].(datasourceSchema.StringAttribute)
		if !ok {
			t.Fatalf("%s attribute is not a string attribute", name)
		}
		if !attr.Optional && !attr.Required {
			t.Errorf("%s attribute is neither optional nor required", name)
		}
	}
}

func TestValidateEndpoint(t *testing.T) {
	tests := []struct {
		endpoint string
		wantErr  bool
	}{
		{endpoint: "https://strong-viper-562.convex.site", wantErr: false},
		{endpoint: "http://localhost:3211", wantErr: false},
		{endpoint: "http://127.0.0.1:8080/prefix", wantErr: false},
		{endpoint: "ftp://example.com", wantErr: true},
		{endpoint: "example.com", wantErr: true},
		{endpoint: "https://", wantErr: true},
		{endpoint: "://bad", wantErr: true},
	}

	for _, tt := range tests {
		t.Run(tt.endpoint, func(t *testing.T) {
			err := validateEndpoint(tt.endpoint)
			if tt.wantErr && err == nil {
				t.Fatal("expected an error")
			}
			if !tt.wantErr && err != nil {
				t.Fatalf("unexpected error: %v", err)
			}
		})
	}
}
