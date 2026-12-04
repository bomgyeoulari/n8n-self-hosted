# DART(금융감독원 전자공시) MCP 서버

금융감독원 OpenDART API(https://opendart.fss.or.kr)를 Claude Code 등 MCP 클라이언트에서 도구로 쓸 수 있게 해 주는 stdio MCP 서버입니다. Python 3.9 이상의 표준 라이브러리만 사용하므로 별도 패키지를 설치할 필요가 없고, 모든 도구는 조회 전용입니다.

## 제공 도구

| 도구 | 내용 | OpenDART API |
| --- | --- | --- |
| `dart_search_company` | 회사명·영문명·종목코드로 고유번호(corp_code) 검색 | corpCode.xml |
| `dart_get_company_overview` | 기업개황 | company.json |
| `dart_search_disclosures` | 공시 검색(회사·기간·공시유형) | list.json |
| `dart_get_disclosure_document` | 공시서류 원문을 텍스트로 읽기, 키워드 검색 | document.xml |
| `dart_get_periodic_report_info` | 정기보고서 주요정보 28개 항목(배당, 최대주주, 임원, 직원, 보수, 감사의견 등) | DS002 |
| `dart_get_key_financial_accounts` | 단일·다중회사 주요 재무계정 | fnlttSinglAcnt / fnlttMultiAcnt |
| `dart_get_financial_statements` | 단일회사 전체 재무제표(BS·IS·CIS·CF·SCE) | fnlttSinglAcntAll |
| `dart_get_financial_indicators` | 수익성·안정성·성장성·활동성 지표 | fnlttSinglIndx / fnlttCmpnyIndx |
| `dart_get_ownership_reports` | 대량보유 상황보고, 임원·주요주주 소유보고 | majorstock / elestock |
| `dart_get_major_event_reports` | 주요사항보고서 36개 유형(유상증자, 전환사채, 소송, 합병·분할 등) | DS005 |
| `dart_get_registration_statements` | 증권신고서(지분·채무증권, 합병, 분할 등) | DS006 |
| `dart_api_request` | 위 도구가 다루지 않는 OpenDART JSON API 직접 호출 | 임의 |

회사를 지정하는 인자(`corp_code`)에는 8자리 고유번호 외에 6자리 종목코드나 정확한 회사명도 넣을 수 있으며, 회사가 하나로 특정되지 않으면 후보 목록을 돌려줍니다.

## 설정

인증키는 저장소에 넣지 않고 `DART_API_KEY` 환경변수로만 읽습니다. 저장소 루트의 `.mcp.json`이 이 서버를 `dart`라는 이름으로 등록하고 있으므로, 환경변수만 준비되면 Claude Code가 세션 시작 시 서버를 띄웁니다.

Claude Code 클라우드 세션에서는 세션 상단의 클라우드 환경 메뉴에서 환경을 편집해 환경변수 `DART_API_KEY`에 OpenDART 인증키를 넣고, 네트워크 허용 목록에 `opendart.fss.or.kr`이 있는지 확인한 뒤 새 세션을 시작하면 됩니다. OpenDART는 인증키를 요청 헤더가 아니라 URL 파라미터(`crtfc_key`)로 받기 때문에, 헤더에 키를 주입하는 네트워크 시크릿 방식은 쓸 수 없고 환경변수로 넣어야 합니다.

로컬 PC에서는 셸에 `export DART_API_KEY=...`를 해 둔 상태로 저장소 루트에서 `claude`를 실행하면 됩니다. 프로젝트 `.mcp.json`의 서버는 처음 한 번 사용 승인을 요구하므로, 안내가 나오면 승인하거나 `/mcp` 메뉴에서 `dart`를 활성화하세요.

Claude Desktop 등 다른 MCP 클라이언트에서는 다음과 같이 등록할 수 있습니다(경로는 실제 위치로 바꾸십시오).

```json
{
  "mcpServers": {
    "dart": {
      "command": "python3",
      "args": ["/path/to/mcp-servers/dart/dart_mcp_server.py"],
      "env": { "DART_API_KEY": "발급받은 인증키" }
    }
  }
}
```

## 동작 참고

회사 검색에 쓰는 고유번호 목록(약 12만 건, 압축 3.6MB)은 서버가 시작될 때 백그라운드로 내려받아 `~/.cache/dart-mcp`에 하루 동안 보관합니다. 클라우드 컨테이너에서는 내려받는 데 1~4분 정도 걸린 적이 있습니다. MCP 클라이언트는 도구 호출을 60초 안팎에서 끊는 경우가 많아서, 목록이나 용량이 큰 공시서류 원문이 아직 내려받아지는 중이면 도구는 최대 40초까지만 기다린 뒤 "내려받는 중이니 잠시 후 다시 요청하라"는 안내를 돌려주고, 다운로드는 백그라운드에서 계속됩니다. 고유번호(8자리)를 직접 넣는 호출은 목록 없이 바로 처리됩니다. 공시서류 원문 ZIP도 최근 30건까지 같은 위치에 캐시합니다.

OpenDART는 인증키당 하루 20,000건 정도의 호출 한도를 두고 있습니다. 정기보고서·재무정보 API는 2015 사업연도 이후 자료만 제공하고, 주요 재무지표 API는 최근 사업연도 위주로 제공됩니다.

환경변수 `DART_MCP_CACHE_DIR`로 캐시 위치를, `DART_MCP_PREFETCH=0`으로 시작 시 목록 다운로드를, `DART_MCP_LOG_LEVEL`로 stderr 로그 수준을 바꿀 수 있습니다.
