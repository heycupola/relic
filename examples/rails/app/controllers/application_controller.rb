class ApplicationController < ActionController::API
  before_action :require_api_token

  private

  def require_api_token
    expected = ENV["APP_API_TOKEN"]
    return head :service_unavailable if expected.blank?

    provided = request.headers["X-Api-Token"].to_s
    return if ActiveSupport::SecurityUtils.secure_compare(provided, expected)

    head :unauthorized
  end
end
