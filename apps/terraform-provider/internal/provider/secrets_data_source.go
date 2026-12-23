package provider

import (
	"context"
	"fmt"

	"github.com/hashicorp/terraform-plugin-framework-validators/stringvalidator"
	"github.com/hashicorp/terraform-plugin-framework/datasource"
	"github.com/hashicorp/terraform-plugin-framework/datasource/schema"
	"github.com/hashicorp/terraform-plugin-framework/schema/validator"
	"github.com/hashicorp/terraform-plugin-framework/types"
)

var (
	_ datasource.DataSource              = &secretsDataSource{}
	_ datasource.DataSourceWithConfigure = &secretsDataSource{}
)

// NewSecretsDataSource returns the relic_secrets data source.
func NewSecretsDataSource() datasource.DataSource {
	return &secretsDataSource{}
}

type secretsDataSource struct {
	client *Client
}

type secretsDataSourceModel struct {
	Environment   types.String `tfsdk:"environment"`
	Folder        types.String `tfsdk:"folder"`
	Scope         types.String `tfsdk:"scope"`
	Secrets       types.Map    `tfsdk:"secrets"`
	EnvironmentID types.String `tfsdk:"environment_id"`
	FolderID      types.String `tfsdk:"folder_id"`
}

func (d *secretsDataSource) Metadata(_ context.Context, req datasource.MetadataRequest, resp *datasource.MetadataResponse) {
	resp.TypeName = req.ProviderTypeName + "_secrets"
}

func (d *secretsDataSource) Schema(_ context.Context, _ datasource.SchemaRequest, resp *datasource.SchemaResponse) {
	resp.Schema = schema.Schema{
		Description: "Reads and decrypts the secrets in a Relic environment.",
		Attributes: map[string]schema.Attribute{
			"environment": schema.StringAttribute{
				Description: "Environment name or slug.",
				Required:    true,
				Validators:  []validator.String{stringvalidator.LengthAtLeast(1)},
			},
			"folder": schema.StringAttribute{
				Description: "Folder name or slug inside the environment. Omit to read secrets at the environment root.",
				Optional:    true,
				Validators:  []validator.String{stringvalidator.LengthAtLeast(1)},
			},
			"scope": schema.StringAttribute{
				Description: "Only include secrets with this scope: `client`, `server`, or `shared`.",
				Optional:    true,
				Validators:  []validator.String{stringvalidator.OneOf("client", "server", "shared")},
			},
			"secrets": schema.MapAttribute{
				Description: "Map of secret names to decrypted values. Marked sensitive because it contains plaintext secrets.",
				ElementType: types.StringType,
				Computed:    true,
				Sensitive:   true,
			},
			"environment_id": schema.StringAttribute{
				Description: "ID of the environment the secrets were read from.",
				Computed:    true,
			},
			"folder_id": schema.StringAttribute{
				Description: "ID of the folder the secrets were read from. Null when reading the environment root.",
				Computed:    true,
			},
		},
	}
}

func (d *secretsDataSource) Configure(_ context.Context, req datasource.ConfigureRequest, resp *datasource.ConfigureResponse) {
	if req.ProviderData == nil {
		return
	}

	client, ok := req.ProviderData.(*Client)
	if !ok {
		resp.Diagnostics.AddError(
			"Unexpected data source configure type",
			fmt.Sprintf("Expected *Client, got %T. Please report this issue to the provider developers.", req.ProviderData),
		)
		return
	}
	d.client = client
}

func (d *secretsDataSource) Read(ctx context.Context, req datasource.ReadRequest, resp *datasource.ReadResponse) {
	var config secretsDataSourceModel
	resp.Diagnostics.Append(req.Config.Get(ctx, &config)...)
	if resp.Diagnostics.HasError() {
		return
	}

	if d.client == nil {
		resp.Diagnostics.AddError("Provider not configured", "The Relic client is not configured.")
		return
	}

	exportReq := ExportRequest{
		EnvironmentName: config.Environment.ValueString(),
	}
	if configuredString(config.Folder) != "" {
		exportReq.FolderName = config.Folder.ValueString()
	}
	if configuredString(config.Scope) != "" {
		exportReq.Scope = config.Scope.ValueString()
	}

	result, err := d.client.ExportSecrets(ctx, exportReq)
	if err != nil {
		resp.Diagnostics.AddError("Failed to read secrets from Relic", err.Error())
		return
	}

	projectKey, err := unwrapProjectKey(
		result.EncryptedProjectKey,
		result.EncryptedPrivateKey,
		d.client.token,
		result.Salt,
	)
	if err != nil {
		resp.Diagnostics.AddError("Failed to decrypt project key", err.Error())
		return
	}

	values := make(map[string]string, len(result.Secrets))
	for _, secret := range result.Secrets {
		value, err := decryptSecretValue(projectKey, secret.EncryptedValue, result.location(secret.Key))
		if err != nil {
			resp.Diagnostics.AddError(
				"Failed to decrypt secret",
				fmt.Sprintf("Secret %q could not be decrypted: %s", secret.Key, err),
			)
			return
		}
		values[secret.Key] = value
	}

	secretsValue, diags := types.MapValueFrom(ctx, types.StringType, values)
	resp.Diagnostics.Append(diags...)
	if resp.Diagnostics.HasError() {
		return
	}

	state := secretsDataSourceModel{
		Environment:   config.Environment,
		Folder:        config.Folder,
		Scope:         config.Scope,
		Secrets:       secretsValue,
		EnvironmentID: types.StringValue(result.EnvironmentID),
		FolderID:      types.StringNull(),
	}
	if result.FolderID != nil && *result.FolderID != "" {
		state.FolderID = types.StringValue(*result.FolderID)
	}

	resp.Diagnostics.Append(resp.State.Set(ctx, &state)...)
}
