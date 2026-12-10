FROM getlarge/keto:v0.13.0

LABEL org.opencontainers.image.source="https://github.com/getlarge/nestjs-tools"
LABEL org.opencontainers.image.description="Ory Keto preconfigured for the @getlarge/keto-client-wrapper integration tests"
LABEL org.opencontainers.image.licenses="MIT"

COPY ./keto.yaml /home/ory/keto.yaml
COPY ./namespaces.ts /home/ory/namespaces.ts

HEALTHCHECK --interval=30s --timeout=3s --start-period=2s --retries=3 CMD ["keto", "status", "--insecure-disable-transport-security", "--quiet"]

CMD ["serve", "--config", "/home/ory/keto.yaml"]
