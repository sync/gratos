---
"gratos-server": minor
---

`control.closeStreams()` ends every subscription for a shutdown, so a deploy does not wait for open streams. An open subscription stream ends cleanly without `event: complete` (its client subscribes again) and its source is stopped; a subscription whose source setup is still pending, and every new one, gets a 503 with the code `SERVER_SHUTTING_DOWN` at once, without its setup running or being waited for. One-shot SSE answers, a stream whose source has already failed (it still sends that error and `complete`), and every other request are left alone. `control.closingStreams()` says whether it was called. The Effect layer records these ends as `RequestEnded`, not as a client abort.
