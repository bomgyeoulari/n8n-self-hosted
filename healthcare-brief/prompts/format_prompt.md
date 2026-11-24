# 작업
아래 리서치 노트만을 근거로, 첨부된 JSON 스키마에 정확히 맞는 대시보드용 브리핑 JSON 객체 하나를 만드세요. 노트에 없는 사실·수치·링크를 지어내지 마세요.

# 고정값
- id: "{{ID}}" / date: "{{DATE}}" / edition: "{{EDITION}}" / label: "{{LABEL}}" / createdAt: "{{CREATED_AT}}"
- data.date: "{{DATE_LABEL}}" / data.edition: "{{EDITION_TEXT}}"

# 구성 규칙
- items: Tier 1 5건(id t1~t5, no 1~5) + Tier 2 15건 이상(id s6~, no 6~). 총 20건 이상.
- Tier 1: paras 2문단 이상, actions 3개 [["BD·고객사 알림","…"],["계약·소송 체크","…"],["강의·연구 소재","…"]], analysis 4개 필드, sources.
- Tier 2: summary(주요 수치·법안·결론은 **굵게**), impl(실무 한 줄 시사점), analysis 4개 필드, sources.
- analysis: bg(정책·시장 배경 및 연계 동향, 복수 출처 인용) / issue(핵심 법적·규제 쟁점·조문·판례) / stake(이해관계자 입장 및 리스크) / next(향후 일정 및 실무 대응 체크포인트).
- 모든 문단·분석·액션·시사점에서 요지 1~2곳만 **굵게** 표시합니다.
- 출처 표기: 본문 안에서는 [[매체명|URL]] 마크업, sources 배열은 [["매체명 기사번호","URL"]].
- badge: 새 사안 "NEW · 24h", 후속 사안 "UPDATE · 후속"(일정 임박 시 "UPDATE · D-3" 등). btype은 "new"/"update".
- area 1~5, urg "now"(즉시 대응) 또는 "watch"(모니터링).
- viz(선택): 기사 내용상 도움이 될 때만 넣습니다. 입법 단계 → pipeline(steps, current), 가격 변화 → bars(rows: label/from/to, unit), 비율·수치 비교 → bars(rows: label/v/text/tone, max), 일정 → timeline(events: date/label/state), 핵심 수치 → stats(tiles: v/label), 구성비 → split(parts), 처리 결과 → status(rows: label/state/tag).
- kpi: count(총 건수), count_sub("Tier 1 5건 · Tier 2 N건 (NEW a · UPDATE b)"), today(당일 시행·발표 건수), today_sub(내역), dday(가장 임박한 D-Day), dday_sub.
- schedule: [날짜(예 "11.27.(금)"), D-Day("D-2"), 내용] 날짜순, 지난 일정 제외, 10~15줄.
- must: 반드시 기억할 핵심 5가지 [요지, 설명].
- quant: 대시보드 상단 '핵심 정량 변화'용 2~3세트(rows의 v는 숫자).

# 문체
한국어, 전문적·논리적인 문장형 서술. "~로 판단됩니다", "~로 보입니다", "~가능성을 배제할 수 없습니다", "~소지가 있습니다" 같은 완곡한 표현을 씁니다. "첫째·둘째", "특히 주목할 점은" 같은 표현은 남발하지 않습니다. 규정은 본문 또는 괄호로 정확히, 판례는 문장 말미 괄호에 전체 사건번호로 적습니다.

# 리서치 노트
{{NOTES}}
