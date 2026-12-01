package es.uma.urbanpulse.shared.web;

import es.uma.urbanpulse.shared.error.DomainException;
import es.uma.urbanpulse.shared.error.FieldError;
import es.uma.urbanpulse.shared.error.InvalidDataException;
import es.uma.urbanpulse.shared.error.RuleViolationException;
import es.uma.urbanpulse.shared.storage.StorageUnavailableException;
import java.net.URI;
import java.util.List;
import org.apache.tomcat.util.http.fileupload.FileUploadException;
import org.apache.tomcat.util.http.fileupload.MultipartStream;
import org.apache.tomcat.util.http.fileupload.impl.InvalidContentTypeException;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.beans.TypeMismatchException;
import org.springframework.dao.OptimisticLockingFailureException;
import org.springframework.http.HttpHeaders;
import org.springframework.http.HttpStatus;
import org.springframework.http.HttpStatusCode;
import org.springframework.http.ProblemDetail;
import org.springframework.http.ResponseEntity;
import org.springframework.http.converter.HttpMessageNotReadableException;
import org.springframework.security.access.AccessDeniedException;
import org.springframework.security.core.AuthenticationException;
import org.springframework.security.web.firewall.RequestRejectedException;
import org.springframework.web.bind.MethodArgumentNotValidException;
import org.springframework.web.bind.annotation.ExceptionHandler;
import org.springframework.web.bind.annotation.RestControllerAdvice;
import org.springframework.web.context.request.ServletWebRequest;
import org.springframework.web.context.request.WebRequest;
import org.springframework.web.method.annotation.HandlerMethodValidationException;
import org.springframework.web.multipart.MaxUploadSizeExceededException;
import org.springframework.web.multipart.MultipartException;
import org.springframework.web.servlet.mvc.method.annotation.ResponseEntityExceptionHandler;
import org.springframework.web.servlet.resource.NoResourceFoundException;

/**
 * Turns every error of the controllers into the contract's Problem Details body ({@code Problem} in
 * {@code docs/api/openapi.yml}, conventions in {@code docs/api.md}). Spring's own exceptions
 * (unsupported method, missing resource...) come from {@link ResponseEntityExceptionHandler}; this
 * class adds the stable codes, the {@code 422} with {@code errors}, a {@code 500} that reveals
 * nothing and the {@code traceId} of every body ({@link RequestIdFilter}). It is also the only
 * place that knows the status of each domain error ({@code shared.error}).
 *
 * <p>The {@code 401} and {@code 403} of the security filters, and the {@code 400} of a request
 * their firewall refuses, are written by {@code SecurityProblemResponses}. They happen before any
 * controller runs, except the firewall's refusal of a header value or a parameter name, which is
 * thrown when Spring MVC reads it; this class rethrows it so that class answers it too.
 */
@RestControllerAdvice
class ApiExceptionHandler extends ResponseEntityExceptionHandler {

    static final String CODE = "code";
    static final String ERRORS = "errors";
    static final String TRACE_ID = "traceId";
    static final String CONCURRENT_MODIFICATION = "CONCURRENT_MODIFICATION";
    private static final URI ABOUT_BLANK = URI.create("about:blank");

    // What Tomcat raises for a multipart body that is malformed: a stream that ends before its
    // boundary, a wrong boundary, or a Content-Type that is not multipart.
    private static final List<Class<? extends Exception>> MALFORMED_MULTIPART =
            List.of(
                    MultipartStream.MalformedStreamException.class,
                    MultipartStream.IllegalBoundaryException.class,
                    InvalidContentTypeException.class);

    private static final Logger log = LoggerFactory.getLogger(ApiExceptionHandler.class);

    @ExceptionHandler(ApiProblemException.class)
    ResponseEntity<ProblemDetail> handleApiProblem(ApiProblemException ex, WebRequest request) {
        var problem = ProblemDetail.forStatusAndDetail(ex.status(), ex.getMessage());
        ex.code().ifPresent(code -> problem.setProperty(CODE, code));
        if (!ex.fieldErrors().isEmpty()) {
            problem.setProperty(ERRORS, ex.fieldErrors());
        }
        complete(problem, request);

        var headers = new HttpHeaders();
        ex.retryAfter()
                .ifPresent(
                        wait ->
                                headers.set(
                                        HttpHeaders.RETRY_AFTER,
                                        // Rounded up: 899.9 s announced as 899 would
                                        // send an obedient client straight into another 429.
                                        String.valueOf(
                                                Math.max(1, Math.ceilDiv(wait.toMillis(), 1000)))));
        return ResponseEntity.status(ex.status()).headers(headers).body(problem);
    }

    /**
     * The storage of the photos is down, too slow or limiting the calls (ADR-0027): {@code 503}
     * {@code STORAGE_UNAVAILABLE}, not an unexpected error. The log line has the operation and the
     * key, never a URL of the provider ({@link StorageUnavailableException}).
     */
    @ExceptionHandler(StorageUnavailableException.class)
    ResponseEntity<ProblemDetail> handleStorageUnavailable(
            StorageUnavailableException ex, WebRequest request) {
        log.warn("The storage is unavailable answering {}: {}", path(request), ex.getMessage());
        return handleApiProblem(new StorageUnavailableProblem(), request);
    }

    /**
     * A domain rule refused the operation. The domain says which kind of failure it is; the status
     * is decided here, so no entity depends on HTTP (ADR-0020).
     */
    @ExceptionHandler(DomainException.class)
    ProblemDetail handleDomain(DomainException ex, WebRequest request) {
        var status =
                switch (ex) {
                    case RuleViolationException violation -> HttpStatus.CONFLICT;
                    case InvalidDataException invalid -> HttpStatus.UNPROCESSABLE_CONTENT;
                };
        var problem = ProblemDetail.forStatusAndDetail(status, ex.getMessage());
        problem.setProperty(CODE, ex.code());
        if (!ex.fieldErrors().isEmpty()) {
            problem.setProperty(ERRORS, ex.fieldErrors());
        }
        complete(problem, request);
        return problem;
    }

    /**
     * Optimistic locking (ADR-0020, "Conflicts"): the resource changed since the client read its
     * {@code version}. The client reloads it and decides again, so its change never overwrites
     * another one.
     */
    @ExceptionHandler(OptimisticLockingFailureException.class)
    ProblemDetail handleConcurrentModification(
            OptimisticLockingFailureException ex, WebRequest request) {
        var problem =
                ProblemDetail.forStatusAndDetail(
                        HttpStatus.CONFLICT,
                        "Someone else changed this resource since you read it. Reload it and try"
                                + " again.");
        problem.setProperty(CODE, CONCURRENT_MODIFICATION);
        complete(problem, request);
        return problem;
    }

    /**
     * A multipart body the server cannot parse, such as a boundary never closed or missing (#407).
     * It is the client's mistake, so a {@code 400} and no {@code ERROR} line; the parser's message
     * stays in the debug log. A file over the limit is a {@link MaxUploadSizeExceededException},
     * answered with {@code 413} by {@link #handleMaxUploadSizeExceededException}, whose type is
     * closer.
     *
     * <p>Spring wraps every parse failure in the same {@link MultipartException}, the server's own
     * too, such as a full disk while Tomcat writes the temporary file. Only the causes that Tomcat
     * raises for a malformed body are the client's ({@link #MALFORMED_MULTIPART}, {@link
     * #missingBoundary}); any other cause is answered and logged as an unexpected error.
     */
    @ExceptionHandler(MultipartException.class)
    ProblemDetail handleMalformedMultipart(MultipartException ex, WebRequest request)
            throws Exception {
        if (!causedBy(ex, MALFORMED_MULTIPART) && !missingBoundary(ex)) {
            return handleUnexpected(ex, request);
        }
        log.debug("Unreadable multipart body on {}: {}", path(request), ex.getMessage());
        var problem =
                ProblemDetail.forStatusAndDetail(
                        HttpStatus.BAD_REQUEST, "The multipart body cannot be read.");
        problem.setProperty(CODE, MalformedRequestException.CODE);
        complete(problem, request);
        return problem;
    }

    /**
     * Anything unexpected: logged with its stack trace, answered without it. Security exceptions
     * are rethrown so the filters answer them: a service that refuses an action with {@code
     * AccessDeniedException} must stay a {@code 403}, not become a {@code 500} (docs/security.md).
     * So is the firewall's {@code RequestRejectedException}, thrown when Spring MVC reads a header
     * value or a parameter name the firewall refuses: it must stay the {@code 400} of the firewall,
     * not become a {@code 500} with the refused value in an error log line.
     */
    @ExceptionHandler(Exception.class)
    ProblemDetail handleUnexpected(Exception ex, WebRequest request) throws Exception {
        if (ex instanceof AccessDeniedException
                || ex instanceof AuthenticationException
                || ex instanceof RequestRejectedException) {
            throw ex;
        }
        log.error("Unexpected error answering {}", path(request), ex);
        var problem =
                ProblemDetail.forStatusAndDetail(
                        HttpStatus.INTERNAL_SERVER_ERROR,
                        "Something went wrong on our side. Try again later.");
        complete(problem, request);
        return problem;
    }

    @Override
    protected ResponseEntity<Object> handleMethodArgumentNotValid(
            MethodArgumentNotValidException ex,
            HttpHeaders headers,
            HttpStatusCode status,
            WebRequest request) {
        // The same FieldError as the domain errors, so every 422 has one shape.
        List<FieldError> errors =
                ex.getBindingResult().getFieldErrors().stream()
                        .map(
                                error ->
                                        new FieldError(
                                                error.getField(),
                                                String.valueOf(error.getDefaultMessage())))
                        .toList();
        var problem =
                ProblemDetail.forStatusAndDetail(
                        HttpStatus.UNPROCESSABLE_CONTENT,
                        InvalidDataException.summary(errors.size()));
        problem.setProperty(CODE, InvalidDataException.CODE);
        problem.setProperty(ERRORS, errors);
        return handleExceptionInternal(
                ex, problem, headers, HttpStatus.UNPROCESSABLE_CONTENT, request);
    }

    @Override
    protected ResponseEntity<Object> handleHttpMessageNotReadable(
            HttpMessageNotReadableException ex,
            HttpHeaders headers,
            HttpStatusCode status,
            WebRequest request) {
        // The parser's message names Java types and positions: not for the client.
        var problem =
                ProblemDetail.forStatusAndDetail(
                        HttpStatus.BAD_REQUEST, "The request body is not valid JSON.");
        problem.setProperty(CODE, MalformedRequestException.CODE);
        return handleExceptionInternal(ex, problem, headers, HttpStatus.BAD_REQUEST, request);
    }

    /**
     * A path or query value of the wrong type: a malformed UUID, an unknown status, a text page.
     */
    @Override
    protected ResponseEntity<Object> handleTypeMismatch(
            TypeMismatchException ex,
            HttpHeaders headers,
            HttpStatusCode status,
            WebRequest request) {
        return malformedParameters(ex, List.of(String.valueOf(ex.getPropertyName())), request);
    }

    /** A query value out of its range, such as {@code size} over 100 ({@code docs/api.md}). */
    @Override
    protected ResponseEntity<Object> handleHandlerMethodValidationException(
            HandlerMethodValidationException ex,
            HttpHeaders headers,
            HttpStatusCode status,
            WebRequest request) {
        var names =
                ex.getParameterValidationResults().stream()
                        .map(result -> result.getMethodParameter().getParameterName())
                        .map(String::valueOf)
                        .toList();
        return malformedParameters(ex, names, request);
    }

    /**
     * A file over the multipart limit, refused while the request is read ({@code StorageConfig}).
     */
    @Override
    protected ResponseEntity<Object> handleMaxUploadSizeExceededException(
            MaxUploadSizeExceededException ex,
            HttpHeaders headers,
            HttpStatusCode status,
            WebRequest request) {
        var problem =
                ProblemDetail.forStatusAndDetail(
                        HttpStatus.CONTENT_TOO_LARGE, FileTooLargeException.DETAIL);
        problem.setProperty(CODE, FileTooLargeException.CODE);
        return handleExceptionInternal(ex, problem, headers, HttpStatus.CONTENT_TOO_LARGE, request);
    }

    @Override
    protected ResponseEntity<Object> handleNoResourceFoundException(
            NoResourceFoundException ex,
            HttpHeaders headers,
            HttpStatusCode status,
            WebRequest request) {
        // Spring's detail names its static resource handling, which tells the client nothing.
        var problem =
                ProblemDetail.forStatusAndDetail(
                        HttpStatus.NOT_FOUND, "The resource does not exist.");
        return handleExceptionInternal(ex, problem, headers, HttpStatus.NOT_FOUND, request);
    }

    @Override
    protected ResponseEntity<Object> handleExceptionInternal(
            Exception ex,
            Object body,
            HttpHeaders headers,
            HttpStatusCode statusCode,
            WebRequest request) {
        if (body instanceof ProblemDetail problem) {
            complete(problem, request);
        }
        return super.handleExceptionInternal(ex, body, headers, statusCode, request);
    }

    // Spring's detail names Java types and echoes the value: the parameter name is enough.
    private ResponseEntity<Object> malformedParameters(
            Exception ex, List<String> parameters, WebRequest request) {
        var problem =
                ProblemDetail.forStatusAndDetail(
                        HttpStatus.BAD_REQUEST,
                        "Invalid value of the parameter " + String.join(", ", parameters) + ".");
        problem.setProperty(CODE, MalformedRequestException.CODE);
        return handleExceptionInternal(
                ex, problem, new HttpHeaders(), HttpStatus.BAD_REQUEST, request);
    }

    /**
     * Fills what the contract requires and Spring leaves empty: {@code type} is required in {@code
     * Problem}, and Spring Framework 7 no longer defaults it to {@code about:blank}. Adds the id of
     * the request as {@code traceId}, the same as the {@code X-Request-ID} header and the logs.
     */
    private static void complete(ProblemDetail problem, WebRequest request) {
        if (problem.getType() == null) {
            problem.setType(ABOUT_BLANK);
        }
        if (problem.getInstance() == null) {
            problem.setInstance(URI.create(path(request)));
        }
        if (request instanceof ServletWebRequest servlet) {
            RequestIdFilter.current(servlet.getRequest())
                    .ifPresent(id -> problem.setProperty(TRACE_ID, id));
        }
    }

    private static String path(WebRequest request) {
        return request instanceof ServletWebRequest servlet
                ? servlet.getRequest().getRequestURI()
                : "";
    }

    /**
     * A multipart Content-Type without a boundary. Tomcat reports it as a plain {@link
     * FileUploadException} without a cause; the only other plain one it throws wraps the error it
     * failed on, which may be the server's.
     */
    private static boolean missingBoundary(Throwable error) {
        for (var cause = error; cause != null; cause = cause.getCause()) {
            if (cause.getClass() == FileUploadException.class && cause.getCause() == null) {
                return true;
            }
        }
        return false;
    }

    private static boolean causedBy(Throwable error, List<Class<? extends Exception>> types) {
        for (var cause = error; cause != null; cause = cause.getCause()) {
            var current = cause;
            if (types.stream().anyMatch(type -> type.isInstance(current))) {
                return true;
            }
        }
        return false;
    }
}
