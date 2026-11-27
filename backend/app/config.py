from pydantic_settings import BaseSettings, SettingsConfigDict


class Settings(BaseSettings):
    """App configuration, read from environment variables (or backend/.env)."""

    model_config = SettingsConfigDict(env_file=".env", extra="ignore")

    # Local dev default; docker-compose overrides it to point at the `db` service.
    database_url: str = (
        "postgresql://reply_challenge:reply_challenge@localhost:5432/reply_challenge"
    )
    db_pool_min_size: int = 1
    db_pool_max_size: int = 10


settings = Settings()
