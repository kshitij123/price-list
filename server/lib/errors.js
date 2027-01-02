/**
 * Shared error types for the JSON API.
 *   HttpError       status + message (thrown by readJson / decodePages)
 *   ServiceError    status + code + message (upstream-service failures;
 *                   ScanError and VoiceError are thin subclasses)
 *   ValidationError bad caller input -> HTTP 400 (re-exported from
 *                   adminService.js, which historically owned it)
 */

class HttpError extends Error {
  constructor(status, message) { super(message); this.status = status; }
}

class ServiceError extends Error {
  constructor(status, code, message) { super(message); this.status = status; this.code = code; }
}

class ValidationError extends Error {}

export { HttpError, ServiceError, ValidationError };
