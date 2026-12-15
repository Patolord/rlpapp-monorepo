#!/usr/bin/env bash
# Build do web na Vercel ("buildCommand" de apps/web/vercel.json; a Vercel roda dentro de apps/web).
#
# Publica o backend no Convex e, com ele no ar, builda o web apontando para ele. Quem decide o
# deployment do Convex é a CONVEX_DEPLOY_KEY do ambiente: a de produção em Production, a de preview
# (um deployment por branch) em Preview e a do staging no branch `staging`.
#
# O branch `staging` é um deployment Preview da Vercel com uma chave de um deployment do Convex do
# tipo `prod` (persistente). A CLI do Convex recusa essa combinação ("non-production build
# environment"), para que a chave de produção nunca publique a partir de um preview. A checagem só é
# desligada quando o branch é `staging` E a chave é a do deployment de staging; em qualquer outro
# caso ela continua valendo.
set -euo pipefail

STAGING_BRANCH=staging
STAGING_CONVEX_DEPLOYMENT=energized-grouse-17

args=()
if [ "${VERCEL_GIT_COMMIT_REF:-}" = "$STAGING_BRANCH" ]; then
  case "${CONVEX_DEPLOY_KEY:-}" in
    "prod:${STAGING_CONVEX_DEPLOYMENT}|"*)
      echo "vercel-build-web: branch $STAGING_BRANCH publicando no Convex de staging ($STAGING_CONVEX_DEPLOYMENT)."
      args+=(--check-build-environment disable)
      ;;
    *)
      echo "vercel-build-web: branch $STAGING_BRANCH sem a chave do Convex de staging ($STAGING_CONVEX_DEPLOYMENT); recusando o build." >&2
      echo "vercel-build-web: confira CONVEX_DEPLOY_KEY em Preview, branch $STAGING_BRANCH, na Vercel." >&2
      exit 1
      ;;
  esac
fi

cd "$(dirname "$0")/../packages/backend"
exec npx convex deploy ${args[@]+"${args[@]}"} --cmd 'cd ../../apps/web && pnpm run build'
