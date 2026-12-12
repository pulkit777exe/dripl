#!/bin/bash

# Google Cloud Run Deployment Script for Dripl Backend
# Usage: ./scripts/deploy-cloudrun.sh [http|ws|all|secrets|help]

set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
ROOT_DIR="$(dirname "$SCRIPT_DIR")"
REGION=us-central1
SHARED_SECRETS="DATABASE_URL=dripl-database-url:latest,INTERNAL_SECRET=dripl-internal-secret:latest,FRONTEND_URL=dripl-frontend-url:latest"

RED='\033[0;31m'
GREEN='\033[0;32m'
NC='\033[0m'

log() { echo -e "${GREEN}[deploy]${NC} $1"; }
error() { echo -e "${RED}[error]${NC} $1" >&2; exit 1; }

check_gcloud() {
  if ! command -v gcloud &> /dev/null; then
    error "gcloud CLI is not installed. Install: https://cloud.google.com/sdk/docs/install"
  fi
  local account
  if ! account=$(gcloud auth list --filter=status:ACTIVE --format="value(account)") || [ -z "$account" ]; then
    error "Not authenticated. Run: gcloud auth login"
  fi
  if ! PROJECT_ID=$(gcloud config get-value project 2>/dev/null) || [ -z "$PROJECT_ID" ] || [ "$PROJECT_ID" = "(unset)" ]; then
    error "No GCP project set. Run: gcloud config set project YOUR_PROJECT_ID"
  fi
}

deploy_http() {
  log "Deploying http-server to Cloud Run..."
  local image="${DRIPL_IMAGE_REPOSITORY:-gcr.io/$PROJECT_ID}/dripl-http"
  local api_url="${NEXT_PUBLIC_API_URL:-}"
  local env_vars project_number url
  if [ -z "$api_url" ]; then
    if ! project_number=$(gcloud projects describe "$PROJECT_ID" --format="value(projectNumber)") ||
      [[ ! "$project_number" =~ ^[0-9]+$ ]]; then
      error "Could not look up the project number. Set NEXT_PUBLIC_API_URL to the public HTTP service URL."
    fi
    api_url="https://dripl-http-$project_number.$REGION.run.app"
  fi
  if [[ ! "$api_url" =~ ^https://[^/@?#,[:space:]]+(/api)?/?$ ]]; then
    error "NEXT_PUBLIC_API_URL must be an HTTPS origin with an optional /api suffix."
  fi
  env_vars="NODE_ENV=production,NEXT_PUBLIC_API_URL=${api_url%/}"
  if [ -n "${IMAGE_S3_REGION:-}" ]; then
    env_vars+=",IMAGE_S3_REGION=$IMAGE_S3_REGION"
  fi
  if [ -n "${IMAGE_S3_ENDPOINT:-}" ]; then
    env_vars+=",IMAGE_S3_ENDPOINT=$IMAGE_S3_ENDPOINT"
  fi

  cd "$ROOT_DIR"
  log "Building Docker image..."
  docker build \
    --target http-server \
    -t "$image" \
    -f docker/Dockerfile.cloudrun .

  log "Pushing image to $image..."
  docker push "$image"

  log "Deploying to Cloud Run..."
  gcloud run deploy dripl-http \
    --image "$image" \
    --platform managed \
    --region "$REGION" \
    --allow-unauthenticated \
    --port 8080 \
    --memory 512Mi \
    --cpu 1 \
    --min-instances 0 \
    --max-instances 1 \
    --update-env-vars "$env_vars" \
    --update-secrets "$SHARED_SECRETS,JWT_SECRET=dripl-jwt-secret:latest,BFF_CLIENT_SECRET=dripl-bff-client-secret:latest,GOOGLE_CLIENT_ID=dripl-google-client-id:latest,GOOGLE_CLIENT_SECRET=dripl-google-client-secret:latest,SMTP_USER=dripl-smtp-user:latest,SMTP_PASS=dripl-smtp-pass:latest,IMAGE_S3_BUCKET=dripl-image-s3-bucket:latest,IMAGE_S3_ACCESS_KEY_ID=dripl-image-s3-access-key-id:latest,IMAGE_S3_SECRET_ACCESS_KEY=dripl-image-s3-secret-access-key:latest"

  url=$(gcloud run services describe dripl-http --region "$REGION" --format="value(status.url)")
  log "http-server deployed successfully!"
  log "URL: $url"
}

deploy_ws() {
  log "Deploying ws-server to Cloud Run..."
  local image="${DRIPL_IMAGE_REPOSITORY:-gcr.io/$PROJECT_ID}/dripl-ws"
  local http_url url
  if ! http_url=$(gcloud run services describe dripl-http --region "$REGION" --format="value(status.url)") || [[ "$http_url" != https://?* ]]; then
    error "Could not resolve the dripl-http service URL. Deploy the HTTP service first."
  fi

  cd "$ROOT_DIR"
  log "Building Docker image..."
  docker build \
    --target ws-server \
    -t "$image" \
    -f docker/Dockerfile.cloudrun .

  log "Pushing image to $image..."
  docker push "$image"

  log "Deploying to Cloud Run..."
  gcloud run deploy dripl-ws \
    --image "$image" \
    --platform managed \
    --region "$REGION" \
    --allow-unauthenticated \
    --port 8080 \
    --memory 512Mi \
    --cpu 1 \
    --min-instances 0 \
    --max-instances 1 \
    --no-use-http2 \
    --timeout 3600s \
    --update-env-vars "NODE_ENV=production,HTTP_SERVER_URL=$http_url" \
    --remove-secrets JWT_SECRET \
    --update-secrets "$SHARED_SECRETS"

  url=$(gcloud run services describe dripl-ws --region "$REGION" --format="value(status.url)")
  log "ws-server deployed successfully!"
  log "URL: $url"
}

upsert_secret() {
  local name=$1 value=$2
  if gcloud secrets describe "$name" >/dev/null 2>&1; then
    printf '%s' "$value" | gcloud secrets versions add "$name" --data-file=-
  else
    printf '%s' "$value" | gcloud secrets create "$name" --data-file=-
  fi
}

setup_secrets() {
  log "Setting up Google Cloud Secrets..."
  local db_url jwt_secret internal_secret bff_client_secret google_client_id google_client_secret
  local frontend_url smtp_user smtp_pass image_bucket image_access_key image_secret_key

  read -rs -p "DATABASE_URL: " db_url; printf '\n'
  read -rs -p "JWT_SECRET (at least 32 characters): " jwt_secret; printf '\n'
  read -rs -p "INTERNAL_SECRET (at least 32 characters): " internal_secret; printf '\n'
  read -rs -p "BFF_CLIENT_SECRET (match the frontend deployment): " bff_client_secret; printf '\n'
  read -r -p "GOOGLE_CLIENT_ID: " google_client_id
  read -rs -p "GOOGLE_CLIENT_SECRET: " google_client_secret; printf '\n'
  read -r -p "FRONTEND_URL (e.g. https://your-app.vercel.app): " frontend_url
  read -r -p "SMTP_USER: " smtp_user
  read -rs -p "SMTP_PASS: " smtp_pass; printf '\n'
  read -r -p "IMAGE_S3_BUCKET: " image_bucket
  read -rs -p "IMAGE_S3_ACCESS_KEY_ID: " image_access_key; printf '\n'
  read -rs -p "IMAGE_S3_SECRET_ACCESS_KEY: " image_secret_key; printf '\n'

  if (( ${#jwt_secret} < 32 || ${#internal_secret} < 32 || ${#bff_client_secret} < 32 )); then
    error "JWT_SECRET, INTERNAL_SECRET, and BFF_CLIENT_SECRET each need at least 32 characters."
  fi
  if [[ "$jwt_secret" = "$internal_secret" || "$bff_client_secret" = "$internal_secret" || "$bff_client_secret" = "$jwt_secret" ]]; then
    error "JWT_SECRET, INTERNAL_SECRET, and BFF_CLIENT_SECRET need different values."
  fi
  if [[ -z "$db_url" || -z "$google_client_id" || -z "$google_client_secret" || -z "$smtp_user" || -z "$smtp_pass" || -z "$image_bucket" || -z "$image_access_key" || -z "$image_secret_key" ]]; then
    error "Database, Google OAuth, SMTP, and S3-compatible storage values are required."
  fi
  if [[ "$frontend_url" != https://?* ]]; then
    error "FRONTEND_URL must be the frontend's HTTPS URL."
  fi

  gcloud services enable secretmanager.googleapis.com
  upsert_secret dripl-database-url "$db_url"
  upsert_secret dripl-jwt-secret "$jwt_secret"
  upsert_secret dripl-internal-secret "$internal_secret"
  upsert_secret dripl-bff-client-secret "$bff_client_secret"
  upsert_secret dripl-google-client-id "$google_client_id"
  upsert_secret dripl-google-client-secret "$google_client_secret"
  upsert_secret dripl-frontend-url "$frontend_url"
  upsert_secret dripl-smtp-user "$smtp_user"
  upsert_secret dripl-smtp-pass "$smtp_pass"
  upsert_secret dripl-image-s3-bucket "$image_bucket"
  upsert_secret dripl-image-s3-access-key-id "$image_access_key"
  upsert_secret dripl-image-s3-secret-access-key "$image_secret_key"
  log "Secrets stored in Secret Manager."
}

show_help() {
  cat << EOF
Google Cloud Run Deployment Script for Dripl Backend

Usage: $0 [command]

Commands:
  http        Deploy http-server only
  ws          Deploy ws-server only
  all         Deploy both services (default)
  secrets     Setup Google Cloud secrets
  help        Show this help message

Prerequisites:
  1. Install gcloud CLI: https://cloud.google.com/sdk/docs/install
  2. Authenticate: gcloud auth login
  3. Set project: gcloud config set project YOUR_PROJECT_ID
  4. Enable APIs: gcloud services enable run.googleapis.com artifactregistry.googleapis.com secretmanager.googleapis.com
  5. Configure a Docker Artifact Registry repository and Docker authentication.
  6. Setup secrets: $0 secrets
  7. Grant the Cloud Run service identities access to their mapped secrets.
  8. Apply the database migrations before deploying the services.

Deployment settings:
  DRIPL_IMAGE_REPOSITORY   Image prefix (e.g. us-central1-docker.pkg.dev/PROJECT/REPOSITORY).
                           Defaults to gcr.io/PROJECT for an existing migrated repository.
  NEXT_PUBLIC_API_URL      Public HTTP origin used in saved image URLs.
                           Defaults to the Cloud Run service's predictable run.app URL.
  IMAGE_S3_REGION         Region for the HTTP service's image bucket.
  IMAGE_S3_ENDPOINT       S3-compatible endpoint for providers such as Backblaze B2.
  BFF_CLIENT_SECRET       Set the same value in the frontend deployment.

  For Backblaze B2, set IMAGE_S3_REGION and IMAGE_S3_ENDPOINT when deploying HTTP.
  The AWS defaults are us-east-1 and s3.us-east-1.amazonaws.com.
EOF
}

# Main
case "${1:-all}" in
  help|--help|-h)
    show_help
    ;;
  http|ws|all|secrets)
    check_gcloud
    log "Using project: $PROJECT_ID"
    case "${1:-all}" in
      http) deploy_http ;;
      ws) deploy_ws ;;
      all)
        deploy_http
        deploy_ws
        log "All services deployed!"
        ;;
      secrets) setup_secrets ;;
    esac
    ;;
  *)
    error "Unknown command: $1. Use 'help' for usage."
    ;;
esac
