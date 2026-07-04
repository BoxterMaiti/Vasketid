# Deployment Guide

## Prerequisites

Install the Firebase CLI globally:
```
npm install -g firebase-tools
firebase login
```

## 1. Deploy Firestore Security Rules

```
firebase deploy --only firestore:rules
```

## 2. Deploy Cloud Functions (the scraper)

```
cd functions
npm install
cd ..
firebase deploy --only functions
```

This deploys two functions to `europe-west1`:
- **scrapeStatus** — runs every minute via Cloud Scheduler, scrapes Status.asp and writes to Firestore
- **scrapeNow** — HTTP endpoint for manual on-demand scrape (GET request)

After deploying, the scraper will run automatically within 1 minute and populate the `laundry/status` Firestore document.

## 3. Deploy the Web App (Firebase Hosting)

```
npm run build
firebase deploy --only hosting
```

Your app will be live at: `https://vasketid-fa35d.web.app`

## Deploy Everything at Once

```
cd functions && npm install && cd ..
npm run build
firebase deploy
```

## Firestore Data Structure

The scraper writes to: `laundry/status`

```json
{
  "machines": [
    {
      "id": "vask-1",
      "name": "VASK 1",
      "type": "washer",
      "status": "free",
      "price": "18,00 kr.",
      "remainingTime": null,
      "startTime": null
    }
  ],
  "scrapedAt": "<Firestore Timestamp>",
  "lastUpdated": "<ISO string>",
  "source": "https://84-246-243-120.easy.vasketid.dk/Status.asp"
}
```

## Manual Scrape Trigger

After deploying functions, you can trigger an immediate scrape:
```
curl https://europe-west1-vasketid-fa35d.cloudfunctions.net/scrapeNow
```
