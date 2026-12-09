/** Prepare a draft only: normal Dockge review, port diagnostics and deployment still apply. */
export function portabaseComposeDraft(address: string, projectSecret: string, databasePassword: string) {
    const url = new URL(address);
    if (![ "http:", "https:" ].includes(url.protocol) || url.username || url.password || url.search || url.hash || url.pathname !== "/" || !url.port || Number(url.port) < 1024 || !/^[a-f0-9]{64}$/.test(projectSecret) || !/^[a-f0-9]{64}$/.test(databasePassword)) {
        throw new Error("Invalid Portabase installation settings");
    }
    return {
        compose: `services:
  portabase:
    image: portabase/portabase:latest
    restart: unless-stopped
    environment:
      PROJECT_URL: \${PROJECT_URL:?}
      PROJECT_SECRET: \${PROJECT_SECRET:?}
      DATABASE_URL: postgresql://portabase:\${POSTGRES_PASSWORD:?}@db:5432/portabase?schema=public
      API_ENABLED: "true"
    ports:
      - "${url.port}:80"
    volumes:
      - portabase-data:/data
    depends_on:
      db:
        condition: service_healthy
    healthcheck:
      test: ["CMD-SHELL", "curl -f http://localhost/api/health || exit 1"]
      interval: 30s
      timeout: 5s
      retries: 3
      start_period: 60s
  db:
    image: postgres:17-alpine
    restart: unless-stopped
    environment:
      POSTGRES_DB: portabase
      POSTGRES_USER: portabase
      POSTGRES_PASSWORD: \${POSTGRES_PASSWORD:?}
    volumes:
      - postgres-data:/var/lib/postgresql/data
    healthcheck:
      test: ["CMD-SHELL", "pg_isready -U portabase -d portabase"]
      interval: 10s
      timeout: 5s
      retries: 5
volumes:
  portabase-data:
  postgres-data:
`,
        env: `PROJECT_URL=${url.origin}\nPROJECT_SECRET=${projectSecret}\nPOSTGRES_PASSWORD=${databasePassword}\n`,
    };
}
