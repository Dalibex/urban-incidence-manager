package es.uma.urbanpulse.incidents.controller;

import es.uma.urbanpulse.incidents.dto.AttachmentResponse;
import es.uma.urbanpulse.incidents.dto.CreateIncidentRequest;
import es.uma.urbanpulse.incidents.dto.ReportResponse;
import es.uma.urbanpulse.incidents.dto.StatusChangeResponse;
import es.uma.urbanpulse.incidents.entity.IncidentStatus;
import es.uma.urbanpulse.incidents.service.EvidenceService;
import es.uma.urbanpulse.incidents.service.IncidentReportService;
import es.uma.urbanpulse.incidents.service.ReportQueryService;
import es.uma.urbanpulse.shared.security.AuthenticatedUser;
import es.uma.urbanpulse.shared.web.PageRequests;
import es.uma.urbanpulse.shared.web.PageResponse;
import es.uma.urbanpulse.shared.web.QueryParameters;
import jakarta.validation.Valid;
import jakarta.validation.constraints.Max;
import jakarta.validation.constraints.Min;
import java.io.IOException;
import java.net.URI;
import java.util.List;
import java.util.Objects;
import java.util.Set;
import java.util.UUID;
import org.springframework.data.domain.Sort;
import org.springframework.http.MediaType;
import org.springframework.http.ResponseEntity;
import org.springframework.security.core.annotation.AuthenticationPrincipal;
import org.springframework.util.MultiValueMap;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PathVariable;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RequestHeader;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RequestParam;
import org.springframework.web.bind.annotation.RequestPart;
import org.springframework.web.bind.annotation.RestController;
import org.springframework.web.multipart.MultipartFile;
import org.springframework.web.servlet.support.ServletUriComponentsBuilder;

/**
 * The citizen's reports (ADR-0029): {@code createReport}, {@code listReports}, {@code getReport},
 * {@code listReportStatusChanges}, {@code listReportAttachments} and {@code
 * createReportAttachment}. Only citizens reach them ({@code ApiAuthorizationRules}); the services
 * answer {@code 404} for a report another citizen sent.
 */
@RestController
@RequestMapping("/api/v1/reports")
class ReportController {

    // The query parameters of the lists; any other one is a 400. None may repeat. There is no
    // sort: each list has one order.
    private static final Set<String> PAGE_PARAMETERS = Set.of("page", "size");
    private static final Set<String> LIST_PARAMETERS = Set.of("page", "size", "status");

    private final IncidentReportService reporting;
    private final ReportQueryService reports;
    private final EvidenceService evidence;

    ReportController(
            IncidentReportService reporting, ReportQueryService reports, EvidenceService evidence) {
        this.reporting = reporting;
        this.reports = reports;
        this.evidence = evidence;
    }

    /**
     * A retry with the same {@code Idempotency-Key} answers {@code 201} with the report already
     * created (#289), as it is now.
     */
    @PostMapping
    ResponseEntity<ReportResponse> create(
            @Valid @RequestBody CreateIncidentRequest request,
            @RequestHeader(name = IncidentController.IDEMPOTENCY_KEY, required = false)
                    String idempotencyKey,
            @AuthenticationPrincipal AuthenticatedUser user) {
        var report =
                idempotencyKey == null
                        ? reporting.createReport(request, user.id())
                        : reporting.createReport(
                                request,
                                user.id(),
                                IncidentController.parseIdempotencyKey(idempotencyKey));
        var response = reports.getOwn(report.getPublicId(), user.id());
        URI location =
                ServletUriComponentsBuilder.fromCurrentRequest()
                        .path("/{id}")
                        .buildAndExpand(response.id())
                        .toUri();
        return ResponseEntity.created(location).body(response);
    }

    @GetMapping
    PageResponse<ReportResponse> list(
            @AuthenticationPrincipal AuthenticatedUser user,
            @RequestParam MultiValueMap<String, String> parameters,
            @RequestParam(defaultValue = "0") @Min(0) int page,
            @RequestParam(defaultValue = "20") @Min(1) @Max(100) int size,
            @RequestParam(required = false) List<IncidentStatus> status) {
        QueryParameters.requireKnownAndFilled(parameters, LIST_PARAMETERS);
        QueryParameters.requireSingle(parameters, PAGE_PARAMETERS);
        return reports.listOwn(user.id(), status, PageRequests.of(page, size, Sort.unsorted()));
    }

    @GetMapping("/{reportId}")
    ReportResponse get(
            @AuthenticationPrincipal AuthenticatedUser user, @PathVariable UUID reportId) {
        return reports.getOwn(reportId, user.id());
    }

    @GetMapping("/{reportId}/status-changes")
    PageResponse<StatusChangeResponse> timeline(
            @AuthenticationPrincipal AuthenticatedUser user,
            @PathVariable UUID reportId,
            @RequestParam MultiValueMap<String, String> parameters,
            @RequestParam(defaultValue = "0") @Min(0) int page,
            @RequestParam(defaultValue = "20") @Min(1) @Max(100) int size) {
        QueryParameters.requireKnownAndFilled(parameters, PAGE_PARAMETERS);
        QueryParameters.requireSingle(parameters, PAGE_PARAMETERS);
        return reports.timeline(reportId, user.id(), PageRequests.of(page, size, Sort.unsorted()));
    }

    @GetMapping("/{reportId}/attachments")
    List<AttachmentResponse> photos(
            @AuthenticationPrincipal AuthenticatedUser user, @PathVariable UUID reportId) {
        return evidence.listOfReport(reportId, user.id());
    }

    /** {@code 201} with the new photo, or {@code 200} with the one a retry found (no Location). */
    @PostMapping(path = "/{reportId}/attachments", consumes = MediaType.MULTIPART_FORM_DATA_VALUE)
    ResponseEntity<AttachmentResponse> addPhoto(
            @AuthenticationPrincipal AuthenticatedUser user,
            @PathVariable UUID reportId,
            @RequestPart("file") MultipartFile file)
            throws IOException {
        var upload =
                evidence.uploadToReport(
                        reportId,
                        user.id(),
                        Objects.requireNonNullElse(file.getOriginalFilename(), ""),
                        file.getBytes());
        if (!upload.created()) {
            return ResponseEntity.ok(upload.attachment());
        }
        var location =
                ServletUriComponentsBuilder.fromCurrentContextPath()
                        .path("/api/v1/attachments/{id}/content")
                        .buildAndExpand(upload.attachment().id())
                        .toUri();
        return ResponseEntity.created(location).body(upload.attachment());
    }
}
