package com.einar115.thearchivist.controller;

import com.einar115.thearchivist.config.OpenApiConfig;
import com.einar115.thearchivist.dto.request.DocumentMetadataRequest;
import com.einar115.thearchivist.dto.request.RejectRequest;
import com.einar115.thearchivist.dto.response.DocumentContentResponse;
import com.einar115.thearchivist.dto.response.DocumentSummaryResponse;
import com.einar115.thearchivist.dto.response.SubmitResponse;
import com.einar115.thearchivist.entity.RoleEntity;
import com.einar115.thearchivist.model.MainUser;
import com.einar115.thearchivist.service.DocumentService;
import io.swagger.v3.oas.annotations.Operation;
import io.swagger.v3.oas.annotations.responses.ApiResponse;
import io.swagger.v3.oas.annotations.security.SecurityRequirement;
import io.swagger.v3.oas.annotations.tags.Tag;
import jakarta.validation.Valid;
import org.springframework.http.HttpStatus;
import org.springframework.http.MediaType;
import org.springframework.http.ResponseEntity;
import org.springframework.security.core.annotation.AuthenticationPrincipal;
import org.springframework.web.bind.annotation.*;
import org.springframework.web.multipart.MultipartFile;

import java.io.IOException;
import java.util.List;
import java.util.UUID;

@RestController
@RequestMapping("/api/v1/documents")
@Tag(name = "Documents", description = "Submission, review and removal of lore documents")
@SecurityRequirement(name = OpenApiConfig.SESSION_COOKIE)
public class DocumentController {

    private final DocumentService documentService;

    public DocumentController(DocumentService documentService) {
        this.documentService = documentService;
    }

    @GetMapping
    @Operation(summary = "List documents",
            description = "An `UPLOADER` gets the documents they submitted; an `ADMIN_DOCUMENTS` user gets every document.")
    @ApiResponse(responseCode = "200", description = "The documents, with their review status")
    public ResponseEntity<List<DocumentSummaryResponse>> getDocuments(@AuthenticationPrincipal MainUser user) {
        // The hierarchy makes every admin an UPLOADER too, so only the admin role widens the list.
        boolean isAdmin = user.getRoles().contains(RoleEntity.RoleEnum.ADMIN_DOCUMENTS.name());
        return ResponseEntity.ok(documentService.list(user.getId(), isAdmin));
    }

    // Multipart: the metadata travels as form fields next to the file, so it is bound with @ModelAttribute.
    @PostMapping(value = "/submit", consumes = MediaType.MULTIPART_FORM_DATA_VALUE)
    @Operation(summary = "Submit a document for review",
            description = """
                    Uploads a PDF, Word, Markdown or plain-text file, up to 10 MB, with its lore metadata as form \
                    fields. The text is extracted now, and the document waits as `PENDING` until an administrator \
                    approves it. Requires the `UPLOADER` role.""")
    @ApiResponse(responseCode = "201", description = "Submitted and waiting for review")
    @ApiResponse(responseCode = "400", description = "Empty file, file name too long, or invalid metadata")
    @ApiResponse(responseCode = "409", description = "The same file was already submitted")
    @ApiResponse(responseCode = "413", description = "The file exceeds the upload size limit")
    @ApiResponse(responseCode = "415", description = "The file type is not supported")
    @ApiResponse(responseCode = "422", description = "No text could be extracted from the file")
    public ResponseEntity<SubmitResponse> submit(@RequestParam("file") MultipartFile file, @Valid @ModelAttribute DocumentMetadataRequest metadata, @AuthenticationPrincipal MainUser user) throws IOException {
        SubmitResponse response = documentService.submit(file, metadata, user.getId());
        return ResponseEntity.status(HttpStatus.CREATED).body(response);
    }

    @DeleteMapping("/{id}")
    @Operation(summary = "Delete a document",
            description = "Removes the document and its vectors, whatever its status. Requires the `ADMIN_DOCUMENTS` role.")
    @ApiResponse(responseCode = "204", description = "Deleted")
    @ApiResponse(responseCode = "404", description = "No document with that id")
    @ApiResponse(responseCode = "409", description = "Another administrator changed the document meanwhile")
    public ResponseEntity<Void> delete(@PathVariable UUID id) {
        documentService.delete(id);
        return ResponseEntity.noContent().build();
    }

    @GetMapping("/{id}/content")
    @Operation(summary = "Get the extracted text of a document",
            description = "What the chat would read once approved, to review it first. Requires the `ADMIN_DOCUMENTS` role.")
    @ApiResponse(responseCode = "200", description = "The document and its text")
    @ApiResponse(responseCode = "404", description = "No document with that id")
    public ResponseEntity<DocumentContentResponse> getDocumentContent(@PathVariable UUID id) {
        return ResponseEntity.ok(documentService.getContent(id));
    }

    @PostMapping("/{id}/approve")
    @Operation(summary = "Approve a pending document",
            description = "Indexes the document into the vector store, so the chat can use it. Requires the `ADMIN_DOCUMENTS` role.")
    @ApiResponse(responseCode = "204", description = "Approved and indexed")
    @ApiResponse(responseCode = "404", description = "No document with that id")
    @ApiResponse(responseCode = "409", description = "The document is not pending review, or another administrator changed it meanwhile")
    public ResponseEntity<Void> approveDocument(@PathVariable UUID id, @AuthenticationPrincipal MainUser user) {
        documentService.approve(id, user.getId());
        return ResponseEntity.noContent().build();
    }

    @PostMapping("/{id}/reject")
    @Operation(summary = "Reject a pending document",
            description = "The optional reason is shown to the uploader in their document list. Requires the `ADMIN_DOCUMENTS` role.")
    @ApiResponse(responseCode = "204", description = "Rejected")
    @ApiResponse(responseCode = "400", description = "The reason is longer than 500 characters")
    @ApiResponse(responseCode = "404", description = "No document with that id")
    @ApiResponse(responseCode = "409", description = "The document is not pending review, or another administrator changed it meanwhile")
    public ResponseEntity<Void> reject(@PathVariable UUID id, @Valid @RequestBody RejectRequest request, @AuthenticationPrincipal MainUser user) {
        documentService.reject(id, request.reason(), user.getId());
        return ResponseEntity.noContent().build();
    }

}
