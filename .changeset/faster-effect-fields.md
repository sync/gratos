---
"gratos-server": patch
---

Effect resolvers are faster: a query with many Effect fields runs about 1.6× faster through `handle()`, because each field's span no longer captures a stack trace. The spans, their parents, attributes and sampling are unchanged; a defect's stack still names its field (`at resolve Query.field`), without a location inside gratos-server. The server also caches the Accept values it has negotiated.
