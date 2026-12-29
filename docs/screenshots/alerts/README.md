# Alerts screenshots

Captured with:

```bash
BASE_URL=http://localhost:4175 node scripts/doc-screenshots.mjs alerts
```

The group turns on the three alerts that are off at first, with the amounts the
app proposes. The seed's Dining out budget is over its limit, which is what fills
the list.

- **The ntfy topic is replaced before the picture.** Anyone who knows a topic can
  read its messages, so no real one is printed, not even a throwaway one.
- **The browser is told it was never asked about notifications.** A headless one
  answers that they are blocked, and the image would show the wrong state.

## Language

English, with the browser locale pinned as well as the app's. See
[the screenshots README](../README.md).
