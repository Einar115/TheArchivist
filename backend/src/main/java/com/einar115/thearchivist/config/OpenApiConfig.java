package com.einar115.thearchivist.config;

import com.einar115.thearchivist.dto.response.ChatSourceResponse;
import com.einar115.thearchivist.dto.response.ErrorResponse;
import io.swagger.v3.core.converter.ModelConverters;
import io.swagger.v3.oas.models.Components;
import io.swagger.v3.oas.models.OpenAPI;
import io.swagger.v3.oas.models.PathItem;
import io.swagger.v3.oas.models.info.Info;
import io.swagger.v3.oas.models.info.Contact;
import io.swagger.v3.oas.models.media.Content;
import io.swagger.v3.oas.models.media.MediaType;
import io.swagger.v3.oas.models.media.Schema;
import io.swagger.v3.oas.models.responses.ApiResponse;
import io.swagger.v3.oas.models.responses.ApiResponses;
import io.swagger.v3.oas.models.security.SecurityScheme;
import io.swagger.v3.oas.models.servers.Server;
import org.springdoc.core.customizers.OpenApiCustomizer;
import org.springframework.beans.factory.ObjectProvider;
import org.springframework.boot.info.BuildProperties;
import org.springframework.context.annotation.Bean;
import org.springframework.context.annotation.Configuration;

import java.util.List;
import java.util.Optional;

@Configuration
public class OpenApiConfig {
    /** Name the endpoints use in @SecurityRequirement to say they need a logged-in session. */
    public static final String SESSION_COOKIE = "sessionCookie";

    @Bean
    OpenAPI theArchivistOpenApi(ObjectProvider<BuildProperties> buildProperties) {
        // build-info.properties only exists when Gradle built the app; running from the IDE without it shows "dev".
        String version = Optional.ofNullable(buildProperties.getIfAvailable()).map(BuildProperties::getVersion).orElse("dev");

        return new OpenAPI()
                .info(new Info()
                        .title("The Archivist API")
                        .version(version)
                        .description("""
                                Retrieval-augmented chat over the shared-universe lore of video games. \
                                Uploaders submit documents, administrators review them, and approved documents \
                                are indexed so the chat can answer with numbered citations to its sources.

                                **Authentication:** log in with `POST /api/v1/auth/login`; the session travels in the \
                                `ARCHIVIST_SESSION` cookie. **CSRF:** every POST and DELETE needs the `XSRF-TOKEN` \
                                cookie echoed in the `X-XSRF-TOKEN` header; Swagger UI does this for you.""")
                        .contact(new Contact().name("Einar115").url("https://github.com/Einar115/TheArchivist")))
                // Relative to wherever the description is served from. Left out, springdoc writes the host of the
                // request, and the exported docs/openapi.yaml would point to the port the export ran on.
                .servers(List.of(new Server().url("/").description("The server hosting this description")))
                .components(new Components().addSecuritySchemes(SESSION_COOKIE, new SecurityScheme()
                        .type(SecurityScheme.Type.APIKEY)
                        .in(SecurityScheme.In.COOKIE)
                        .name("ARCHIVIST_SESSION")
                        .description("Session cookie set by POST /api/v1/auth/login.")));
    }

    /**
     * Adds what every endpoint shares but springdoc cannot see in the controllers: the errors Spring Security answers
     * before the request reaches them, and the ErrorResponse body of every error.
     */
    @Bean
    OpenApiCustomizer errorResponses() {
        return openApi -> {
            // Registers ErrorResponse under components/schemas, so every error can point to it by reference.
            ModelConverters.getInstance().read(ErrorResponse.class).forEach(openApi.getComponents()::addSchemas);
            // No endpoint returns it as a body (it travels inside the chat's event stream), but the chat describes it.
            ModelConverters.getInstance().read(ChatSourceResponse.class).forEach(openApi.getComponents()::addSchemas);

            openApi.getPaths().values().forEach(path -> path.readOperationsMap().forEach((method, operation) -> {
                ApiResponses responses = operation.getResponses();
                boolean needsSession = operation.getSecurity() != null && !operation.getSecurity().isEmpty();
                if (needsSession) {
                    responses.putIfAbsent("401", new ApiResponse().description("No valid session: log in first"));
                    responses.putIfAbsent("403", new ApiResponse().description("The user lacks the required role, or the CSRF token is missing"));
                } else if (method != PathItem.HttpMethod.GET) {
                    responses.putIfAbsent("403", new ApiResponse().description("Missing or invalid CSRF token"));
                }

                // Every error the app answers has the ErrorResponse body, so the controllers only declare code and description.
                responses.forEach((code, response) -> {
                    if (code.matches("[45]\\d\\d") && response.getContent() == null) {
                        response.content(new Content().addMediaType("application/json",
                                new MediaType().schema(new Schema<>().$ref("#/components/schemas/ErrorResponse"))));
                    }
                });
            }));
        };
    }
}
