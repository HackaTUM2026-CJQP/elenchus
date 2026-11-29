#!/bin/bash
# EC2 user data (Ubuntu 24.04): Docker with the Compose plugin, the Postgres
# client for restores, and /opt/elenchus for deploy.sh. The marker file tells
# you the setup is done.
set -e
apt-get update
DEBIAN_FRONTEND=noninteractive apt-get install -y docker.io docker-compose-v2 postgresql-client-16
usermod -aG docker ubuntu
systemctl enable --now docker
mkdir -p /opt/elenchus && chown ubuntu:ubuntu /opt/elenchus
touch /var/lib/cloud/elenchus-ready
