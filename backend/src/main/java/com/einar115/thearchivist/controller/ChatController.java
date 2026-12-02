package com.einar115.thearchivist.controller;

import com.einar115.thearchivist.dto.request.ChatRequest;
import com.einar115.thearchivist.dto.response.ErrorResponse;
import com.einar115.thearchivist.service.ChatService;
import com.einar115.thearchivist.service.DocumentService;
import io.swagger.v3.oas.annotations.Operation;
import io.swagger.v3.oas.annotations.media.Content;
import io.swagger.v3.oas.annotations.media.Schema;
import io.swagger.v3.oas.annotations.responses.ApiResponse;
import io.swagger.v3.oas.annotations.tags.Tag;
import jakarta.validation.Valid;
import org.springframework.http.MediaType;
import org.springframework.http.codec.ServerSentEvent;
import org.springframework.web.bind.annotation.*;
import reactor.core.publisher.Flux;

import java.util.List;

@RestController
@RequestMapping("/api/v1/chat")
@Tag(name = "Chat", description = "Retrieval-augmented questions over the approved documents")
public class ChatController {

    private final ChatService chatService;
    private final DocumentService documentService;

    public ChatController(ChatService chatService, DocumentService documentService) {
        this.chatService = chatService;
        this.documentService = documentService;
    }

    @PostMapping(produces = MediaType.TEXT_EVENT_STREAM_VALUE)
    @Operation(summary = "Ask a question",
            description = """
                    Answers from the approved documents, streamed as server-sent events:

                    1. One `sources` event, whose data is the JSON array of the documents the answer is built from \
                    (`ChatSourceResponse`), numbered as the answer cites them: `[1]`, `[2]`...
                    2. One unnamed event per token of the answer. A space separates `data:` from the token, which \
                    may start with a space of its own. A token with line breaks arrives as several `data:` lines of \
                    the same event, to be joined with `\\n`.

                    `universe` and `canonOnly` narrow the documents searched. Swagger UI waits for the whole \
                    stream before showing it.""")
    // springdoc would describe the Flux of ServerSentEvent as a JSON array; the wire format is plain text.
    @ApiResponse(responseCode = "200", description = "The event stream",
            content = @Content(mediaType = MediaType.TEXT_EVENT_STREAM_VALUE, schema = @Schema(type = "string",
                    example = "event:sources\ndata: [{\"number\":1,\"documentId\":\"5f0c…\",\"title\":\"Hyrule Historia\","
                            + "\"universe\":\"The Legend of Zelda\",\"work\":null,\"canonicity\":\"CANON\"}]\n\n"
                            + "data: Hyrule\n\ndata:  fell [1].\n\n")))
    // Explicit, unlike in the other controllers: with "produces" set, springdoc would give it the type of the stream.
    @ApiResponse(responseCode = "400", description = "Missing or invalid fields",
            content = @Content(mediaType = MediaType.APPLICATION_JSON_VALUE, schema = @Schema(implementation = ErrorResponse.class)))
    public Flux<ServerSentEvent<Object>> chat(@Valid @RequestBody ChatRequest request) {
        return chatService.ask(request);
    }

    @GetMapping("/universes")
    @Operation(summary = "List the universes with approved documents",
            description = "The values the `universe` filter of the chat can take, sorted alphabetically.")
    @ApiResponse(responseCode = "200", description = "The universe names")
    public List<String> universes() {
        return documentService.findApprovedUniverses();
    }

}
