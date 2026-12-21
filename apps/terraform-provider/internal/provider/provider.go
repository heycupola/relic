package provider

import (
	"context"
	"fmt"
	"net/url"
	"os"
	"strings"

	"github.com/hashicorp/terraform-plugin-framework/datasource"
	"github.com/hashicorp/terraform-plugin-framework/path"
	"github.com/hashicorp/terraform-plugin-framework/provider"
	"github.com/hashicorp/terraform-plugin-framework/provider/schema"
	"github.com/hashicorp/terraform-plugin-framework/resource"
	"github.com/hashicorp/terraform-plugin-framework/types"
)

const defaultEndpoint = "https://strong-viper-562.convex.site"

var _ provider.Provider = &relicProvider{}

type relicProvider struct {
	version string
}

type relicProviderModel struct {
	Token     types.String `tfsdk:"token"`
	Endpoint  types.String `tfsdk:"endpoint"`
	OIDCToken types.String `tfsdk:"oidc_token"`
}

// New returns a provider factory for the Terraform Plugin Framework.
func New(version string) func() provider.Provider {
	return func() provider.Provider {
		return &relicProvider{version: version}
	}
}

func (p *relicProvider) Metadata(_ context.Context, _ provider.MetadataRequest, resp *provider.MetadataResponse) {
	resp.TypeName = "relic"
	resp.Version = p.version
}

func (p *relicProvider) Schema(_ context.Context, _ provider.SchemaRequest, resp *provider.SchemaResponse) {
	resp.Schema = schema.Schema{
		Description: "Read secrets from Relic. The provider authenticates with a Relic service account token and decrypts secret values locally.",
		Attributes: map[string]schema.Attribute{
			"token": schema.StringAttribute{
				Description: "Relic service account token. Defaults to the `RELIC_SERVICE_TOKEN` environment variable.",
				Optional:    true,
				Sensitive:   true,
			},
			"endpoint": schema.StringAttribute{
				Description: "Relic API endpoint (the Convex site URL). Defaults to the `RELIC_CONVEX_SITE_URL` environment variable, then `" + defaultEndpoint + "`.",
				Optional:    true,
			},
			"oidc_token": schema.StringAttribute{
				Description: "OIDC identity token for a service account with an OIDC policy. Defaults to the `RELIC_OIDC_TOKEN` environment variable.",
				Optional:    true,
				Sensitive:   true,
			},
		},
	}
}

func (p *relicProvider) Configure(ctx context.Context, req provider.ConfigureRequest, resp *provider.ConfigureResponse) {
	var config relicProviderModel
	resp.Diagnostics.Append(req.Config.Get(ctx, &config)...)
	if resp.Diagnostics.HasError() {
		return
	}

	token := configuredString(config.Token)
	if token == "" {
		token = os.Getenv("RELIC_SERVICE_TOKEN")
	}
	if token == "" {
		resp.Diagnostics.AddAttributeError(
			path.Root("token"),
			"Missing Relic service account token",
			"Set the provider `token` argument or the RELIC_SERVICE_TOKEN environment variable to a Relic service account token.",
		)
		return
	}

	endpoint := configuredString(config.Endpoint)
	if endpoint == "" {
		endpoint = os.Getenv("RELIC_CONVEX_SITE_URL")
	}
	if endpoint == "" {
		endpoint = defaultEndpoint
	}
	endpoint = strings.TrimRight(endpoint, "/")
	if err := validateEndpoint(endpoint); err != nil {
		resp.Diagnostics.AddAttributeError(path.Root("endpoint"), "Invalid Relic endpoint", err.Error())
		return
	}

	oidcToken := configuredString(config.OIDCToken)
	if oidcToken == "" {
		oidcToken = os.Getenv("RELIC_OIDC_TOKEN")
	}

	client := NewClient(endpoint, token, oidcToken)
	resp.DataSourceData = client
	resp.ResourceData = client
}

func (p *relicProvider) Resources(_ context.Context) []func() resource.Resource {
	return nil
}

func (p *relicProvider) DataSources(_ context.Context) []func() datasource.DataSource {
	return []func() datasource.DataSource{
		NewSecretsDataSource,
	}
}

func configuredString(value types.String) string {
	if value.IsNull() || value.IsUnknown() {
		return ""
	}
	return value.ValueString()
}

func validateEndpoint(endpoint string) error {
	parsed, err := url.Parse(endpoint)
	if err != nil {
		return fmt.Errorf("parse endpoint: %w", err)
	}
	if parsed.Scheme != "http" && parsed.Scheme != "https" {
		return fmt.Errorf("endpoint must use http or https, got %q", parsed.Scheme)
	}
	if parsed.Host == "" {
		return fmt.Errorf("endpoint must include a host")
	}
	return nil
}
