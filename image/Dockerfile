# syntax=docker/dockerfile:1
# Generic session image of the OpenCode cloud sessions: common tools, OpenCode and the session
# wrapper. It holds no project — a session clones its repository into /workspace when it starts.
# Built by ../build-image.sh.
FROM ubuntu:24.04

ENV DEBIAN_FRONTEND=noninteractive

RUN apt-get update && apt-get install -y --no-install-recommends \
    ca-certificates curl git gh unzip tini postgresql-client tmux procps \
    && rm -rf /var/lib/apt/lists/*

# AWS CLI v2 (the bundle name follows `uname -m`, so the image builds for x86 and ARM).
RUN arch="$(uname -m)" \
    && curl -fsSL "https://awscli.amazonaws.com/awscli-exe-linux-${arch}.zip" -o /tmp/awscli.zip \
    && unzip -q /tmp/awscli.zip -d /tmp/awscli \
    && /tmp/awscli/aws/install \
    && rm -rf /tmp/awscli /tmp/awscli.zip

RUN curl -fsSL https://deb.nodesource.com/setup_26.x | bash - \
    && apt-get install -y --no-install-recommends nodejs \
    && rm -rf /var/lib/apt/lists/*

RUN curl -LsSf https://astral.sh/uv/install.sh -o /tmp/uv-install.sh

# Chromium for Playwright (a project whose `playwright` package has another version installs its own).
ARG PLAYWRIGHT_VERSION
ENV PLAYWRIGHT_BROWSERS_PATH=/opt/pw-browsers
RUN npx -y "playwright@${PLAYWRIGHT_VERSION}" install --with-deps chromium \
    && chmod -R a+rX /opt/pw-browsers \
    && rm -rf /var/lib/apt/lists/* /root/.npm

RUN userdel -r ubuntu 2>/dev/null || true; useradd -m -u 1000 -s /bin/bash agent \
    && mkdir /workspace && chown agent:agent /workspace

# The gh wrapper adds a fresh GitHub token to every call; it shadows /usr/bin/gh.
COPY --chmod=755 gh /usr/local/bin/gh

USER agent

RUN sh /tmp/uv-install.sh && /home/agent/.local/bin/uv tool install mcp-proxy-for-aws-cli

ARG OPENCODE_VERSION
RUN curl -fsSL https://opencode.ai/v2/install | bash -s -- --version "${OPENCODE_VERSION}" --no-modify-path

ENV PATH="/home/agent/.opencode/bin:/home/agent/.local/bin:${PATH}"

COPY --chown=agent:agent wrapper.ts front.ts aws.ts status.ts session-lambda.ts github-token.ts aws-credentials.ts git-credential-opencode-cloud /app/
RUN git config --global credential.https://github.com.helper /app/git-credential-opencode-cloud

WORKDIR /workspace
EXPOSE 8080 8081
ENTRYPOINT ["/usr/bin/tini", "--"]
CMD ["node", "/app/wrapper.ts"]
