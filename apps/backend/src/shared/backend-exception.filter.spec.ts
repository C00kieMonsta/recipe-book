import { ArgumentsHost, BadGatewayException } from "@nestjs/common";
import { BackendExceptionFilter } from "./backend-exception.filter";
import { BackendLogsService } from "./backend-logs.service";

it("returns a request reference without exposing internal failures", () => {
  const error = jest.fn();
  const logs = {
    error,
    context: { getStore: () => ({ requestId: "request-42" }) },
  } as unknown as BackendLogsService;
  const response = {
    headersSent: false,
    status: jest.fn().mockReturnThis(),
    json: jest.fn(),
  };
  const host = {
    switchToHttp: () => ({
      getResponse: () => response,
      getRequest: () => ({
        method: "POST",
        path: "/api/admin/ledger/inbox/extract-batch",
      }),
    }),
  } as unknown as ArgumentsHost;
  const filter = new BackendExceptionFilter(logs);
  filter.catch(new Error("S3 internal detail"), host);
  expect(error).toHaveBeenCalledWith(
    expect.objectContaining({
      requestId: "request-42",
      error: expect.stringContaining("S3 internal detail"),
    }),
  );
  expect(response.json).toHaveBeenCalledWith({
    statusCode: 500,
    requestId: "request-42",
    message: expect.stringContaining("request-42"),
  });
  expect(JSON.stringify(response.json.mock.calls)).not.toContain(
    "S3 internal detail",
  );
  filter.catch(
    new BadGatewayException({
      code: "ASSISTANT_UPSTREAM",
      message: "Lecture impossible",
    }),
    host,
  );
  expect(response.json).toHaveBeenLastCalledWith({
    code: "ASSISTANT_UPSTREAM",
    message: "Lecture impossible",
    requestId: "request-42",
  });
});
