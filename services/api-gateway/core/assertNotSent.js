/**
 * Enforces: no work after a response is committed. Call at the start of every pipeline stage.
 * @param {import("http").ServerResponse} res
 */
function assertNotSent(res) {
  if (res.headersSent) {
    const e = new Error("Response already sent (pipeline violation)");
    e.name = "PipelineResponseAlreadySentError";
    throw e;
  }
}

module.exports = { assertNotSent };
