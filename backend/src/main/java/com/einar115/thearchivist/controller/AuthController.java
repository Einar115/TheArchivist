package com.einar115.thearchivist.controller;

import com.einar115.thearchivist.config.OpenApiConfig;
import com.einar115.thearchivist.dto.request.AuthRequest;
import com.einar115.thearchivist.dto.request.UserRequest;
import com.einar115.thearchivist.dto.response.AuthResponse;
import com.einar115.thearchivist.dto.response.UserResponse;
import com.einar115.thearchivist.model.MainUser;
import com.einar115.thearchivist.service.AuthService;
import io.swagger.v3.oas.annotations.Operation;
import io.swagger.v3.oas.annotations.media.Content;
import io.swagger.v3.oas.annotations.responses.ApiResponse;
import io.swagger.v3.oas.annotations.security.SecurityRequirement;
import io.swagger.v3.oas.annotations.tags.Tag;
import jakarta.servlet.http.HttpServletRequest;
import jakarta.servlet.http.HttpServletResponse;
import jakarta.validation.Valid;
import org.springframework.http.HttpStatus;
import org.springframework.http.ResponseEntity;
import org.springframework.security.core.annotation.AuthenticationPrincipal;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RestController;

/**
 * Logout is not declared here: it is handled by the LogoutFilter configured in SecurityConfig,
 * which invalidates the session, deletes the cookie and refreshes the CSRF token.
 */
@RestController
@RequestMapping("/api/v1/auth")
@Tag(name = "Auth", description = "Session login, current user and account creation")
public class AuthController {

    private final AuthService authService;

    public AuthController(AuthService authService) {
        this.authService = authService;
    }

    @PostMapping("/login")
    @Operation(summary = "Log in",
            description = "Starts a session: the response sets the `ARCHIVIST_SESSION` cookie and renews the `XSRF-TOKEN` cookie.")
    @ApiResponse(responseCode = "200", description = "Logged in: the user and their roles")
    @ApiResponse(responseCode = "400", description = "Missing or invalid fields")
    @ApiResponse(responseCode = "401", description = "Invalid username or password")
    public ResponseEntity<AuthResponse> login(@Valid @RequestBody AuthRequest authRequest, HttpServletRequest request, HttpServletResponse response) {
        return ResponseEntity.ok(authService.login(authRequest, request, response));
    }

    // Returns 204 when nobody is logged in: this is the bootstrap call of the SPA.
    @GetMapping("/me")
    @Operation(summary = "Get the current user",
            description = "The SPA calls it on startup: it also hands out the `XSRF-TOKEN` cookie that the next POST needs.")
    @ApiResponse(responseCode = "200", description = "The logged-in user")
    // An empty @Content means no body: otherwise springdoc would give the 204 the AuthResponse schema of the return type.
    @ApiResponse(responseCode = "204", description = "Nobody is logged in", content = @Content)
    public ResponseEntity<AuthResponse> me(@AuthenticationPrincipal MainUser user) {
        if (user == null) {
            return ResponseEntity.noContent().build();
        }
        return ResponseEntity.ok(new AuthResponse(user.getUsername(), user.getRoles()));
    }

    @PostMapping("/register")
    @SecurityRequirement(name = OpenApiConfig.SESSION_COOKIE)
    @Operation(summary = "Create a user account", description = "Requires the `ADMIN_DOCUMENTS` role.")
    @ApiResponse(responseCode = "201", description = "Created")
    @ApiResponse(responseCode = "400", description = "Missing or invalid fields")
    @ApiResponse(responseCode = "409", description = "The username is already taken")
    public ResponseEntity<UserResponse> register(@Valid @RequestBody UserRequest userRequest) {
        UserResponse created = authService.register(userRequest);
        return ResponseEntity.status(HttpStatus.CREATED).body(created);
    }
}
