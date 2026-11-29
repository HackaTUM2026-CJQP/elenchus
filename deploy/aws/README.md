# Hosted backend on AWS

The backend students' extensions talk to runs on one EC2 instance in the team
account (eu-central-1), at **https://35-157-177-131.sslip.io**. Everything is
tagged `Name=team01-elenchus`: the `t4g.medium` instance (Ubuntu 24.04 arm64,
30 GB gp3), its Elastic IP `35.157.177.131`, the security group
`team01-elenchus-sg` (22 from the deployer's IP, 80 and 443 from anywhere) and
the key pair `team01-elenchus`. It costs about $1 a day while it runs.

`/opt/elenchus` on the instance holds:

| File | What it is |
| --- | --- |
| `compose.yml` | PostgreSQL, the backend and Caddy; no port but 80/443 is published |
| `Caddyfile` | TLS with a Let's Encrypt certificate and the public route allowlist |
| `.env` | `POSTGRES_*` and `SITE_ADDRESS` (from `.env.example`; server only) |
| `backend/` | The backend of the deployed git ref; `backend/.env` is the server's own (MOCK_AWS=false, the team's AWS keys) |

The App Runner, Lightsail and load balancer APIs are closed to the team
user, and Lambda can't run the ffmpeg ingestion, so it is a plain instance.
[sslip.io](https://sslip.io) resolves `35-157-177-131.sslip.io` to the
Elastic IP, which gives Caddy a hostname to get a certificate for without
owning a domain. The extension only accepts an https backend.

## Public routes

The backend has no login, so Caddy forwards only what the extension calls:

- `GET /api/health`, `GET /api/lectures/{id}/quiz-data`
- `POST /api/lectures/ingest`, `/api/lectures/{id}/weak-spot-questions`, `/api/lectures/{id}/explain`
- `POST /api/questions/{id}/rephrase`, `/attempts`, `/feedback` and `DELETE /api/questions/{id}/feedback`

Everything else answers 404 from the internet: course approval, question
edits and deletes, lecture lists, analytics, slide uploads and `/docs`. The
dashboard isn't hosted. **When the extension starts calling another
endpoint, add it to `Caddyfile`** and deploy, or the hosted extension gets a
404 for it.

## Deploy a new backend version

```sh
deploy/aws/deploy.sh              # origin/main
deploy/aws/deploy.sh my-branch    # origin/my-branch (push it first), or any other ref
```

It copies the ref's `backend/`, `deploy/aws/compose.yml` and
`deploy/aws/Caddyfile` to the server (keeping its `.env` files) and runs
`docker compose up --build -d --wait`.
The backend applies pending migrations on start. SSH needs
`~/.ssh/team01-elenchus.pem` and your IP in the security group:

```sh
aws ec2 authorize-security-group-ingress --group-name team01-elenchus-sg \
  --protocol tcp --port 22 --cidr "$(curl -s https://checkip.amazonaws.com)/32"
```

Logs: `ssh -i ~/.ssh/team01-elenchus.pem ubuntu@35.157.177.131`, then
`cd /opt/elenchus && docker compose logs -f backend`.

## Package the extension for students

```sh
cd extension
npm run build:api-client   # from the deployed ref's backend; see "API clients" in SETUP.md
../deploy/aws/package-extension.sh
```

It makes a production build of a copy of your `extension/` working tree
(it warns when that has uncommitted changes, which would go into the zip) with
`WXT_BACKEND_URL=https://35-157-177-131.sslip.io` and writes
`extension/.output/elenchus-<version>-chrome.zip`, which holds the
`elenchus-<version>-chrome` folder and [INSTALL.txt](INSTALL.txt) (install with
"Load unpacked"). Chrome doesn't install `.crx` files from outside the Chrome
Web Store, so the zip is the way to share it. Your `extension/.env` and your
own unpacked build in `.output/chrome-mv3` stay untouched.

## Set up a new instance

From the repo root, with the team's AWS credentials (the keys in
`backend/.env` work) and `AWS_REGION=eu-central-1`:

```sh
aws ec2 create-key-pair --key-name team01-elenchus --key-type ed25519 \
  --query KeyMaterial --output text > ~/.ssh/team01-elenchus.pem
chmod 600 ~/.ssh/team01-elenchus.pem

tag='Tags=[{Key=Name,Value=team01-elenchus}]'
sg=$(aws ec2 create-security-group --group-name team01-elenchus-sg \
  --description "Elenchus backend: https public, ssh from deployer" \
  --tag-specifications "ResourceType=security-group,$tag" --query GroupId --output text)
aws ec2 authorize-security-group-ingress --group-id "$sg" --ip-permissions \
  "IpProtocol=tcp,FromPort=22,ToPort=22,IpRanges=[{CidrIp=$(curl -s https://checkip.amazonaws.com)/32}]" \
  "IpProtocol=tcp,FromPort=80,ToPort=80,IpRanges=[{CidrIp=0.0.0.0/0}]" \
  "IpProtocol=tcp,FromPort=443,ToPort=443,IpRanges=[{CidrIp=0.0.0.0/0}]"

ami=$(aws ssm get-parameter --query Parameter.Value --output text \
  --name /aws/service/canonical/ubuntu/server/24.04/stable/current/arm64/hvm/ebs-gp3/ami-id)
instance=$(aws ec2 run-instances --image-id "$ami" --instance-type t4g.medium \
  --key-name team01-elenchus --security-group-ids "$sg" \
  --block-device-mappings 'DeviceName=/dev/sda1,Ebs={VolumeSize=30,VolumeType=gp3}' \
  --metadata-options HttpTokens=required --user-data file://deploy/aws/user-data.sh \
  --tag-specifications "ResourceType=instance,$tag" "ResourceType=volume,$tag" \
  --query 'Instances[0].InstanceId' --output text)
alloc=$(aws ec2 allocate-address --domain vpc \
  --tag-specifications "ResourceType=elastic-ip,$tag" --query AllocationId --output text)
aws ec2 wait instance-running --instance-ids "$instance"
aws ec2 associate-address --instance-id "$instance" --allocation-id "$alloc"
```

[user-data.sh](user-data.sh) installs Docker and creates `/opt/elenchus`; it
is done when `/var/lib/cloud/elenchus-ready` exists. Copy `.env.example` to
`/opt/elenchus/.env` with a fresh `POSTGRES_PASSWORD` and the new
`SITE_ADDRESS`, copy your `backend/.env` (MOCK_AWS=false) to
`/opt/elenchus/backend/.env`, `chmod 600` both, then run `deploy.sh` with
`ELENCHUS_HOST=ubuntu@<elastic-ip>`. A new IP means a new hostname: package
the extension again with `ELENCHUS_BACKEND_URL=https://<ip-with-dashes>.sslip.io`.

## Copy a database to the server

The hosted database started as a copy of a local one. To replace it (this
deletes what students did on the server since):

```sh
docker exec reply_challenge_db pg_dump -U reply_challenge -d reply_challenge -Fc --no-owner --no-privileges > /tmp/local.dump
scp -i ~/.ssh/team01-elenchus.pem /tmp/local.dump ubuntu@35.157.177.131:/tmp/
ssh -i ~/.ssh/team01-elenchus.pem ubuntu@35.157.177.131 'cd /opt/elenchus && docker compose stop backend &&
  docker compose exec -T db pg_restore -U reply_challenge -d reply_challenge --clean --if-exists --no-owner --no-privileges < /tmp/local.dump &&
  docker compose start backend'
```

## Tear down

Every copy of the extension zip stops working once the instance or the
Elastic IP is gone.

```sh
aws ec2 terminate-instances --instance-ids <instance-id>   # deletes its volume and the database
aws ec2 release-address --allocation-id <eipalloc-id>
aws ec2 delete-security-group --group-name team01-elenchus-sg   # after the instance is terminated
aws ec2 delete-key-pair --key-name team01-elenchus
```

Look the IDs up by the `team01-elenchus` tag:
`aws ec2 describe-instances --filters Name=tag:Name,Values=team01-elenchus`
and `aws ec2 describe-addresses --filters Name=tag:Name,Values=team01-elenchus`.
