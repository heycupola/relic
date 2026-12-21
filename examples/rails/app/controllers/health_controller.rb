class HealthController < ApplicationController
  def show
    render json: {
      status: "ok",
      database_configured: ENV["DATABASE_URL"].present?,
      secret_key_base_configured: ENV["SECRET_KEY_BASE"].present?,
      api_token_configured: ENV["APP_API_TOKEN"].present?,
    }
  end
end
