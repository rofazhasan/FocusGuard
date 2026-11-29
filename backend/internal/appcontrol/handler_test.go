package appcontrol

import (
	"bytes"
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"testing"

	"github.com/focusguard/focusguard/backend/internal/auth"
	"github.com/focusguard/focusguard/backend/internal/events"
	"github.com/google/uuid"
)

func reqWithUser(method, target string, body interface{}) *http.Request {
	var buf bytes.Buffer
	if body != nil {
		_ = json.NewEncoder(&buf).Encode(body)
	}
	req := httptest.NewRequest(method, target, &buf)
	req.Header.Set("Content-Type", "application/json")
	claims := &auth.Claims{
		UserID: uuid.MustParse("00000000-0000-0000-0000-000000000001"),
		Email:  "demo@focusguard.local",
		Role:   "OWNER",
	}
	return req.WithContext(auth.WithUserClaims(req.Context(), claims))
}

func TestControlApp_ProtectedProcessReturns403(t *testing.T) {
	h := NewHandler(nil, events.NewHub())
	for _, app := range []string{"Finder", "Terminal", "VS Code", "explorer.exe"} {
		req := reqWithUser(http.MethodPost, "/api/v1/apps/control", map[string]string{
			"appName": app,
			"action":  "QUIT_APP",
		})
		w := httptest.NewRecorder()
		h.ControlApp(w, req)
		if w.Code != http.StatusForbidden {
			t.Fatalf("expected 403 for protected app %q, got %d", app, w.Code)
		}
	}
}

func TestControlApp_InvalidURLReturns400(t *testing.T) {
	h := NewHandler(nil, events.NewHub())
	req := reqWithUser(http.MethodPost, "/api/v1/apps/control", map[string]string{
		"action": "OPEN_URL",
		"url":    "javascript:alert(1)",
	})
	w := httptest.NewRecorder()
	h.ControlApp(w, req)
	if w.Code != http.StatusBadRequest {
		t.Fatalf("expected 400 for non-http URL, got %d", w.Code)
	}
}

func TestCreateTimeExtensionRequest_Succeeds(t *testing.T) {
	h := NewHandler(nil, events.NewHub())
	req := reqWithUser(http.MethodPost, "/api/v1/requests/extension", map[string]interface{}{
		"deviceName":       "Chrome Extension",
		"targetValue":      "youtube.com",
		"requestedMinutes": 15,
		"reason":           "Lecture video",
	})
	w := httptest.NewRecorder()
	h.CreateTimeExtensionRequest(w, req)
	if w.Code != http.StatusCreated {
		t.Fatalf("expected 201, got %d: %s", w.Code, w.Body.String())
	}
}
