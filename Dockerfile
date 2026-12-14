ARG PARENT_VERSION=3.2.12-node26.14.0
ARG PORT=3000
ARG PORT_DEBUG=9229

FROM defradigital/node-development:${PARENT_VERSION} AS development
ARG PARENT_VERSION
LABEL uk.gov.defra.ffc.parent-image=defradigital/node-development:${PARENT_VERSION}

ARG PORT
ARG PORT_DEBUG
ENV PORT=${PORT}
# A published port only reaches the inspector if it listens beyond the container's loopback
ENV INSPECTOR_HOST=0.0.0.0
EXPOSE ${PORT} ${PORT_DEBUG}

COPY --chown=node:node package*.json ./
RUN npm install --ignore-scripts
COPY --chown=node:node ./src ./src
COPY --chown=node:node ./openapi ./openapi

CMD [ "npm", "run", "docker:dev" ]

FROM defradigital/node:${PARENT_VERSION} AS production
ARG PARENT_VERSION
LABEL uk.gov.defra.ffc.parent-image=defradigital/node:${PARENT_VERSION}

# Add curl to template.
# CDP PLATFORM HEALTHCHECK REQUIREMENT
USER root
RUN apk add --no-cache curl
USER node

COPY --from=development /home/node/package*.json ./
COPY --from=development /home/node/src ./src/
COPY --from=development /home/node/openapi ./openapi/

RUN npm ci --ignore-scripts --omit=dev

ARG PORT
ENV PORT=${PORT}
EXPOSE ${PORT}

# swagger-ui-dist probes localStorage on load; under Node 26 that writes an ExperimentalWarning to stderr, which CDP logs as an error
ENV NODE_OPTIONS=--no-webstorage

CMD [ "node", "src" ]
