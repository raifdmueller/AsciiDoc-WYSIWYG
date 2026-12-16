@SUC-02 @SUC-03 @SUC-04 @BR-14 @BR-15
Feature: The API accepts only local, authorised requests
  As an integrator
  I want the backend to reject foreign requests
  So that websites in the same browser cannot read or change documents

  Background:
    Given the backend runs for a project

  @REQ-030
  Scenario: Only the loopback interface is used
    Then the backend accepts connections on 127.0.0.1
    And the backend refuses connections on every other interface

  @REQ-032
  Scenario Outline: Requests failing the access checks are rejected
    When a client sends GET "/api/v1/document?path=index.adoc" with <variation>
    Then the response status is <status>
    And the response code is "<code>"

    Examples:
      | variation                            | status | code             |
      | no Authorization header              | 401    | UNAUTHORIZED     |
      | a wrong token                        | 401    | UNAUTHORIZED     |
      | Host header "evil.example:8080"      | 403    | FORBIDDEN_HOST   |
      | Origin header "https://evil.example" | 403    | FORBIDDEN_ORIGIN |

  @REQ-033
  Scenario Outline: Paths outside the allowed documents are rejected
    When a client sends GET "/api/v1/document?path=<path>" with a valid token
    Then the response status is <status>

    Examples:
      | path                    | status |
      | ../outside.adoc         | 400    |
      | /etc/passwd             | 400    |
      | .git/config             | 400    |
      | docs/readme.txt         | 400    |
      | link-to-outside.adoc    | 404    |
      | missing.adoc            | 404    |

  @REQ-037
  Scenario: Token and contents never appear in the log
    When the writer opens and saves a document
    Then the backend log contains neither the token nor any document content

  @REQ-040
  Scenario Outline: Every response carries the security headers
    When a client requests "<path>" with valid access
    Then the response has the header "Content-Security-Policy" with "default-src 'self'; base-uri 'none'; frame-ancestors 'none'"
    And the response has the header "Referrer-Policy" with "no-referrer"
    And the response has the header "X-Content-Type-Options" with "nosniff"
    And the response has no "Access-Control-Allow-Origin" header

    Examples:
      | path                       |
      | /                          |
      | /api/v1/status             |
      | /api/v1/document?path=a.adoc |

  @REQ-036
  Scenario: Every save attempt is logged
    When the writer saves a document
    Then the backend log has one line with the path, the result code and the duration
