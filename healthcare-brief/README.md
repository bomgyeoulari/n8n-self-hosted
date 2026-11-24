# 헬스케어 규제 데일리 — Gemini 이관 키트

Claude에서 만든 보건의료·제약·법조 일일 브리핑 대시보드를 Gemini로 매일 실행할 수 있도록 코드, 프롬프트, 데이터 스키마, 기존 기록(11.23.~11.24., 3개 판)을 모은 폴더입니다.

## 폴더 구성

| 경로 | 내용 |
|---|---|
| `dashboard/index.html` | 단독 실행형 대시보드. 파일 하나로 열리며 지금까지의 판이 내장되어 있습니다. 달력 아카이브, 분야 필터, 기사별 시각화, JSON 가져오기 포함 |
| `dashboard/data/` | 판별 JSON(`briefings/<id>.json`)과 목록(`index.json`). 웹 서버에 함께 올리면 대시보드가 자동으로 읽습니다 |
| `schema/briefing.schema.json` | 한 판(edition)의 JSON 스키마. Gemini 구조화 출력에 그대로 씁니다 |
| `prompts/gemini_app_prompt.md` | Gemini 앱(Gem·예약된 작업)에 붙여넣는 프롬프트 |
| `prompts/research_prompt.md`, `prompts/format_prompt.md` | 자동 실행 스크립트가 쓰는 2단계 프롬프트(리서치 → JSON 변환) |
| `scripts/run_daily.py` | Gemini API로 매일 실행하는 스크립트(저장·목록 갱신·내장 데이터 갱신·마크다운 출력·Google Docs 기록 선택) |
| `automation/github-actions-daily.yml` | GitHub Actions 예약 실행 템플릿(매일 06:47 KST) |
| `automation/n8n-workflow.json` | n8n 워크플로 템플릿(매일 06:47 + '지금 업데이트' 웹훅) |

## 방법 A. 코드 없이 Gemini 앱으로 (가장 간단)

1. `prompts/gemini_app_prompt.md`의 구분선 아래 내용을 복사해 Gemini에 붙여넣습니다. 매일 돌리려면 Gem 지침이나 '예약된 작업'으로 저장합니다.
2. 결과의 ```json 코드 블록을 복사합니다.
3. 대시보드의 **JSON 가져오기**에 붙여넣고 '저장하고 보기'를 누릅니다.
   - Claude의 비공개 대시보드 링크에서 가져오면 그 대시보드의 저장소에 기록되어 어느 기기에서 열어도 보입니다(본인 계정으로 로그인한 경우).
   - `dashboard/index.html`에서 가져오면 그 브라우저에만 저장됩니다. 다른 기기와 공유하려면 방법 B를 쓰세요.

## 방법 B. Gemini API로 완전 자동 실행

### 1) 로컬에서 한 번 시험

```bash
cd healthcare-brief
python3 -m pip install -r scripts/requirements.txt
export GEMINI_API_KEY="AI Studio에서 발급한 키"
export GEMINI_MODEL="gemini-2.5-pro"     # 사용 가능한 최신 모델 ID로 바꿔도 됩니다
python3 scripts/run_daily.py --edition am --dry-run   # 저장 없이 결과 JSON만 확인
python3 scripts/run_daily.py --edition am             # 저장 + 대시보드 갱신
```

실행하면 `dashboard/data/`에 새 판이 저장되고 `dashboard/index.html`의 내장 데이터가 갱신되므로, 그 HTML 파일 하나만 열어도 최신 판이 보입니다. `out/<id>.md`에는 읽기용 마크다운 브리핑이, `out/<id>.notes.md`에는 리서치 노트가 남습니다.

### 2) 매일 자동 실행 — 둘 중 하나

**GitHub Actions**
1. `automation/github-actions-daily.yml`을 저장소 루트의 `.github/workflows/`로 옮깁니다.
2. 저장소 Settings → Secrets and variables → Actions에 `GEMINI_API_KEY`(필수)를 등록합니다. 필요하면 `GEMINI_MODEL` 변수도 등록합니다.
3. 매일 06:47(KST)에 실행되어 결과를 커밋합니다. Actions 탭의 'Run workflow'가 '지금 업데이트' 버튼 역할을 합니다.

**n8n(자체 호스팅)**
1. n8n 서버에 이 폴더를 `/home/node/healthcare-brief`로 두고, Python 3와 `scripts/requirements.txt` 패키지를 설치하고, 컨테이너 환경 변수에 `GEMINI_API_KEY`를 넣습니다.
2. `automation/n8n-workflow.json`을 가져오기(Import)합니다. 최신 n8n에서는 Execute Command 노드가 기본으로 꺼져 있을 수 있으니, 그 경우 관리자 설정에서 허용해야 합니다.
3. 웹훅 주소(`.../webhook/healthcare-brief-update`)를 `dashboard/index.html` 상단의 `CONFIG.updateWebhook`에 넣으면 '지금 업데이트' 버튼이 나타나고, 누를 때마다 수시판을 작성합니다.

### 3) 대시보드 보기

- **가장 간단:** `dashboard/index.html`을 내려받아 브라우저로 엽니다(최근 60개 판이 내장됩니다).
- **웹으로 보기:** `dashboard/` 폴더를 정적 호스팅에 올립니다. GitHub Pages 무료 요금제는 공개 주소가 되므로, 비공개로 보려면 접근 제한을 걸 수 있는 호스팅을 쓰거나 파일을 직접 여는 방식을 권합니다.

## (선택) Google Docs 월별 아카이브에 자동 기록

1. Google Cloud에서 서비스 계정을 만들고 Docs API를 켠 뒤 키(JSON)를 받습니다.
2. 월별 아카이브 문서를 서비스 계정 이메일과 '편집자'로 공유합니다.
3. 환경 변수를 넣습니다:
   - `GOOGLE_SERVICE_ACCOUNT_FILE=/경로/sa.json`(GitHub Actions에서는 `GOOGLE_SA_JSON` 시크릿에 키 내용을 넣으면 됩니다)
   - `GDOC_ARCHIVE_IDS={"2026-11":"월별 문서 ID","2026-12":"…"}`
   - `DASHBOARD_URL=대시보드 주소`(선택)
4. 이후 실행마다 문서 끝에 제목, 핵심 요약, 일정 표, Tier 1(실무 액션·상세 분석 ①~④), Tier 2(상세 포함), Must-Remember, 원문 링크가 서식과 함께 추가됩니다.

## 데이터 형식 요약

- 판 id: `YYYY-MM-DD-am`(정기), `YYYY-MM-DD-manual-HHMM`(수시)
- 마크업: `**굵게**`, `[[표시|https://링크]]`
- 항목: Tier 1 5건(`paras`, `actions` 3개, `analysis` 4단계, `sources`, 선택 `viz`), Tier 2 15건 이상(`summary`, `impl`, `analysis`, `sources`, 선택 `viz`)
- 시각화(`viz`): `pipeline`(입법 단계), `bars`(가격 from→to 또는 수치), `timeline`(일정), `stats`(수치 타일), `split`(구성비), `status`(처리 결과)

자세한 필드는 `schema/briefing.schema.json`과 `dashboard/data/briefings/2026-11-24-pm.json`(예시)을 참고하세요.

## 참고

- Gemini의 Google 검색 근거 링크는 원문 주소 대신 Google 리디렉션 주소로 나올 수 있습니다.
- 수치·조문·사건번호는 기사에서 확인한 것만 쓰도록 프롬프트에 지시되어 있지만, 자동 생성 결과는 배포 전에 원문 확인을 권합니다.
- 본 자료는 공개 보도·보도자료를 바탕으로 한 내부 검토용 요약이며, 개별 사안에 대한 법률의견이 아닙니다.
