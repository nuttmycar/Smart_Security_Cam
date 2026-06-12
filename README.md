# Smart Security Cam

[![CI](https://github.com/nuttmycar/Smart_Security_Cam/actions/workflows/fast-ci.yml/badge.svg)](https://github.com/nuttmycar/Smart_Security_Cam/actions/workflows/fast-ci.yml)
[![Regression](https://github.com/nuttmycar/Smart_Security_Cam/actions/workflows/regression.yml/badge.svg)](https://github.com/nuttmycar/Smart_Security_Cam/actions/workflows/regression.yml)

Production-ready on-prem smart surveillance platform for Hikvision cameras with face events, LPR (license plate recognition), AI search, alerts, and analytics.

## Highlights

- Real-time event ingest from SDK bridge to backend
- Face history and AI face similarity search (Qdrant + embedding service)
- LPR history with OCR providers and dedup pipeline
- Alert engine for watchlist/blacklist with webhook channels
- Multi-site support (locations), user/role management, and CSV export
- Frontend dashboard with live feeds and analytics charts

## System Architecture

- Frontend: React + Vite + Tailwind
- Backend: Node.js + Express + Sequelize
- Data: MySQL + Redis + Qdrant
- AI Services: embedding-service, lpr-ocr-service, lpr-ocr-easy-service
- Camera integration: sdk-bridge (Hikvision)

## Repository Structure

- backend: API, models, services, workers, regression scripts
- frontend: web UI
- sdk-bridge: Hikvision alarm bridge and handlers
- embedding-service: face embedding provider
- lpr-ocr-service: OCR provider
- lpr-ocr-easy-service: alternate OCR provider
- docker-compose.yml: local orchestration

## Quick Start (Docker)

1. Copy environment file
   - Windows PowerShell: Copy-Item .env.example .env
   - Linux/macOS: cp .env.example .env
2. Update credentials and secrets in .env
3. Start stack
   - docker compose up -d --build
4. Check health
   - Backend: http://localhost:3000/api/health
   - Frontend: http://localhost:8080

## Local Development

### Backend

- Install: npm --prefix backend ci
- Run: npm --prefix backend run dev

### Frontend

- Install: npm --prefix frontend ci
- Run: npm --prefix frontend run dev

## Regression and Pre-release Checks

- Run full backend regression suite:
  - npm --prefix backend run test:regression:all
- Run pre-release check:
  - npm --prefix backend run pre-release:check

Note: Regression scripts depend on running Docker services (backend container name: ssc-backend).

## CI/CD

This repository includes GitHub Actions workflow in .github/workflows/ci.yml:

- Fast CI (push + pull_request):
  - Install backend/frontend dependencies
  - Syntax-check backend JavaScript files
  - Build frontend
- Full regression (push to main + manual workflow_dispatch):
  - Boot compose services
  - Wait for backend health
  - Run backend regression suite

## Security Notes

- Do not commit real .env files, camera credentials, or private SDK binaries
- Place Hikvision SDK binaries under sdk-bridge/sdk (already ignored)

## Deployment

Use deployment and testing guides in project docs:

- DEPLOYMENT_CHECKLIST.md
- TESTING_PLAN.md
- HIKVISION_SETUP.md
- QUICK_START_HIKVISION.md
