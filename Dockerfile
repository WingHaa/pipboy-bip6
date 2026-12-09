FROM ubuntu:22.04

ENV DEBIAN_FRONTEND=noninteractive
RUN apt-get update && apt-get install -y --no-install-recommends \
      ca-certificates \
      libgtk-3-0 libnotify4 libnss3 libxss1 libxtst6 \
      xdg-utils libatspi2.0-0 libuuid1 libsecret-1-0 \
      libappindicator3-1 libasound2 libdrm2 libgbm1 libxkbcommon0 \
      libx11-xcb1 libxcomposite1 libxdamage1 libxrandr2 libxcursor1 \
      libxi6 libxinerama1 libxrender1 libxext6 libxcb-dri3-0 \
      libxkbcommon-x11-0 libnspr4 libcups2 libatk-bridge2.0-0 libatk1.0-0 \
      libsasl2-2 libsdl2-2.0-0 libaio1 libnuma1 libvte-2.91-0 \
    && rm -rf /var/lib/apt/lists/*

COPY simulator_*.deb /tmp/simulator.deb
RUN dpkg -i /tmp/simulator.deb && rm /tmp/simulator.deb

# Node 20 for zeus-cli (build/preview the watchface from inside the same container)
RUN apt-get update && apt-get install -y --no-install-recommends curl zip unzip \
    && curl -fsSL https://deb.nodesource.com/setup_20.x | bash - \
    && apt-get install -y --no-install-recommends nodejs \
    && npm install -g @zeppos/zeus-cli \
    && rm -rf /var/lib/apt/lists/*

# chrome-sandbox setuid doesn't survive docker; force electron --no-sandbox
ENV ELECTRON_DISABLE_SANDBOX=1

# No browser here: log URLs instead of hijacking the simulator window (make login reads this)
RUN printf '#!/bin/sh\necho "$@" | tee -a /var/log/zeus-open.log\n' > /usr/bin/xdg-open \
    && chmod +x /usr/bin/xdg-open \
    && printf '#!/bin/sh\necho "$@" | tee -a /var/log/zeus-open.log\n' > /usr/lib/node_modules/@zeppos/zeus-cli/private-modules/zeppos-app-utils/dist/modules/open/xdg-open \
    && chmod +x /usr/lib/node_modules/@zeppos/zeus-cli/private-modules/zeppos-app-utils/dist/modules/open/xdg-open

WORKDIR /project
CMD ["/opt/simulator/simulator", "--no-sandbox"]
