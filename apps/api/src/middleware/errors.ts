import type { ErrorRequestHandler } from 'express';

export const jsonErrors: ErrorRequestHandler = (
  error, _req, res, next
) => {
  if (res.headersSent) {
    next(error);
    return;
  }

  res.set('Cache-Control', 'no-store');

  if (error?.type === 'entity.parse.failed') {
    res.status(400).json({
      error: 'Malformed JSON request body'
    });
    return;
  }

  if (error?.type === 'entity.too.large') {
    res.status(413).json({
      error: 'Request body exceeds the permitted size'
    });
    return;
  }

  if (
    error?.type === 'encoding.unsupported' ||
    error?.type === 'charset.unsupported'
  ) {
    res.status(415).json({
      error: 'Unsupported request encoding'
    });
    return;
  }

  if (error?.type === 'request.aborted') {
    res.status(400).json({
      error: 'Request interrupted'
    });
    return;
  }

  // Never expose stack traces, request bodies or database details.
  console.error('Unhandled request processing error');

  res.status(500).json({
    error: 'Internal service error'
  });
};
