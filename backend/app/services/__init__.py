"""The ingestion pipeline, AI/transcription providers and what they share
with the feature routers (``app/<tag>/router.py``).

- ``tum_live``: lecture URL parsing and TUM Live's watch endpoint.
- ``timeline``: dead-air trimming, chunk planning and break-slot snapping.
- ``ingestion``: the chunked background pipeline (audio, transcript, slides,
  break slots, questions) with its job registry.
- ``providers``: picks the media, transcription and AI implementations
  (mock or real) behind the interfaces in ``media_base``,
  ``transcription.base`` and ``ai.base``.
- ``context``: loads transcript and slide context for the AI features.

Services and routers raise the errors in ``errors``; ``app.main`` turns them
into HTTP responses.
"""
