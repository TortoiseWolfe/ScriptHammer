# syntax=docker/dockerfile:1
#
# Image for screenshots.py: Python Playwright with its Chromium already installed.
#
#   docker build -t speckit-wireframe-screenshots .specify/extensions/wireframe/scripts/
#   docker run --rm --user "$(id -u):$(id -g)" -v "$PWD:/work" -w /work \
#     speckit-wireframe-screenshots --svg 003:01
#
# The script itself is not copied in: it is read from the mounted repo, so the
# image never goes stale against it.
FROM mcr.microsoft.com/playwright/python:v1.57.0-noble

# The base image ships the browsers, not the Python package. The version MUST match the tag above.
RUN pip install --no-cache-dir --break-system-packages playwright==1.57.0

# Needs git for the "no arguments = feature named by the branch" mode.
RUN apt-get update \
    && apt-get install -y --no-install-recommends git \
    && rm -rf /var/lib/apt/lists/*

# A mounted worktree is owned by another user than git's safe-directory check expects.
RUN git config --system --add safe.directory '*'

ENTRYPOINT ["python3", ".specify/extensions/wireframe/scripts/screenshots.py"]
