# Assam Holidays 2027

A static website for the Government of Assam holiday list for 2027 (GAD notification, e-file No. 221561/445). It includes calendar subscriptions and downloads for Google Calendar, iPhone and Mac, Outlook and Android.

## Layout

```
data/holidays-2027.json   the source of truth, typed from the official PDF
src/                      styles, script, icons, social image
build.mjs                 generates everything in site/
site/                     the folder you deploy (generated, do not edit)
```

## Build

Node 20.11 or later. The site URL defaults to https://govt-holiday.vercel.app. For another domain, set `SITE_URL`, because the canonical URL, sitemap, social cards and calendar subscribe links all use it:

```sh
SITE_URL=https://your-domain.com node build.mjs
```

On Windows PowerShell:

```powershell
$env:SITE_URL = "https://your-domain.com"; node build.mjs
```

The build stops with an error if any date's weekday doesn't match the weekday printed in the notification.

## Deploy

Upload the `site/` folder to any static host:

- **Netlify or Cloudflare Pages:** set the publish directory to `site`. `_headers` serves the .ics files as `text/calendar`.
- **Vercel:** import the repo; the root `vercel.json` runs the build, publishes `site/` and sets the same headers.
- **GitHub Pages:** push `site/` to the published branch. GitHub serves .ics files correctly without extra settings.

The site must be on HTTPS for Google Calendar and Outlook to subscribe.

## Getting listed on Google

1. Add the domain in [Google Search Console](https://search.google.com/search-console) and verify it.
2. Submit `https://your-domain.com/sitemap.xml`.
3. Use URL Inspection on the home page and request indexing.
4. Check the structured data (Dataset and FAQ) with the [Rich Results Test](https://search.google.com/test/rich-results).

## If the government revises a date

Edit `data/holidays-2027.json`, rebuild, and redeploy. Subscribed calendars pick up the change within about a day.
