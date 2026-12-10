FROM oryd/hydra:v2.2.0

LABEL org.opencontainers.image.source="https://github.com/getlarge/nestjs-tools"
LABEL org.opencontainers.image.description="Ory Hydra preconfigured for the @getlarge/hydra-client-wrapper integration tests"
LABEL org.opencontainers.image.licenses="MIT"

COPY ./hydra.yaml /home/ory/hydra.yaml

HEALTHCHECK --interval=3s --timeout=3s --start-period=2s --retries=3 CMD [ 'wget -nv --spider -t1 http://localhost:4444/health/ready || exit 1' ]

CMD ["serve", "all", "--dev", "--config", "/home/ory/hydra.yaml"]
