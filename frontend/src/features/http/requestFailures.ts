import type { AppFailure } from "../../services/http";

type Destination = "URL" | "Headers" | "Body" | "Environments" | "Settings" | "Authorization" | "Scripts";

const guidance: Readonly<Record<string, [string, string, Destination?]>> = {
  INVALID_URL: ["Invalid URL", "Enter a hostname or an HTTP(S) URL. Check any path parameters.", "URL"],
  INVALID_METHOD: ["Invalid HTTP method", "Choose an HTTP method or edit the custom method.", "URL"],
  INVALID_HEADER: ["Invalid header", "Check enabled header names and values.", "Headers"],
  INVALID_JSON: ["Invalid JSON", "Check the JSON syntax and interpolated values.", "Body"],
  INVALID_BODY: ["Invalid request body", "Review the selected body format or test file.", "Body"],
  UNRESOLVED_VARIABLE: ["Unresolved variable", "Check the active environment and session variables before sending.", "Environments"],
  INVALID_VARIABLE: ["Invalid variable", "Check variable names and limits.", "Environments"],
  REQUEST_TIMEOUT: ["Request timed out", "Check server availability or increase the request timeout.", "Settings"],
  CONNECTION_TIMEOUT: ["Connection timed out", "Check whether the server and port are reachable.", "URL"],
  CONNECTION_REFUSED: ["Connection refused", "Check whether the server is running and listening on the selected port.", "URL"],
  CONNECTION_RESET: ["Connection reset", "Check the server and any local network interruptions.", "URL"],
  NETWORK_UNREACHABLE: ["Network unreachable", "Verify the network connection and destination address.", "URL"],
  TLS_CERTIFICATE_ERROR: ["TLS certificate verification failed", "Check the server certificate or select the correct CA bundle for a private server.", "Settings"],
  TLS_HANDSHAKE_FAILED: ["TLS handshake failed", "Check the server’s HTTPS configuration.", "Settings"],
  REQUEST_QUEUE_FULL: ["Request queue full", "Wait for an active request to finish or change the app’s concurrency limit."],
  EXECUTION_CONFLICT: ["Request could not start", "Wait for the current attempt to finish, then send again."],
  RESPONSE_READ_FAILED: ["Response was interrupted", "Check server logs or network availability before sending again."],
  REQUEST_CANCELLED: ["Request cancelled", "The server may already have received the request."],
};

export function describeFailure(failure: AppFailure): [string, string, Destination?] {
  if (Object.hasOwn(guidance, failure.code)) return guidance[failure.code];
  if (failure.category === "scripting") return ["Script failed", "Review the script and its inputs.", "Scripts"];
  if (failure.code === "REQUEST_VALIDATION_FAILED") return ["Request setup failed", "Review the request configuration.", "Authorization"];
  return ["Request could not complete", "Review the technical details and check the request configuration."];
}

export function resendingRequiresConfirmation(method: string, beforeScript = "") {
  return !!beforeScript.trim() || !["GET", "HEAD", "OPTIONS", "TRACE", "PUT", "DELETE"].includes(method.trim());
}

export function safeDetails(failure: AppFailure) {
  return [failure.code, `Category: ${failure.category}`, `Stage: ${failure.stage}`, failure.message].join("\n");
}
