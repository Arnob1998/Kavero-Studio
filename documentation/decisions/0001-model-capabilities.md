# Require evidence for the requested model operation

A model name can refer to different deployments, hardware and supported settings. Registration records a declaration, while execution requires matching [capability evidence](../../src/modules/model-providers/REGISTRY.md). This can delay first use and require another check when settings change, but a successful probe for one request cannot safely authorize every other request.
