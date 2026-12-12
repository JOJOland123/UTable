export type MemberStatus =
  | "ACTIVE"
  | "PROBATION"
  | "REVIEWING"
  | "TRANSFERRING"
  | "URGENT_CARE"
  | "ALUMNI";

export type CurrencyCode = "CNY" | "USD" | "JPY" | "HKD";

export type SeniorityBand = "JUNIOR" | "SENIOR" | "LEAD";

export interface MemberTag {
  id: string;
  label: string;
  bg: string;
  color: string;
}

export interface WorkExperience {
  period: string;
  org: string;
  role: string;
  project: string;
  level: string;
  location: string;
}

export interface SkillAssessment {
  category: string;
  score: number;
  grade: string;
  endorsements: string;
  daysAgo: number;
}

export interface PersonProfileRow {
  id: number;
  employeeNo: string;
  archiveCode: string;
  jobTitle: string;
  department: string;
  employmentType: string;
  highlightBadge: string;
  noticeTag: string;
  workMode: string;
  tags: readonly MemberTag[];
  experiences: readonly WorkExperience[];
  email: string;
  phoneExt: string;
  fullName: string;
  seniorityBand: SeniorityBand;
  city: string;
  directReports: number;
  monthlySalary: number;
  currency: CurrencyCode;
  baseSalary: number;
  mentorGroup: string;
  levelCode: string;
  recruitChannel: string;
  joinDate: string;
  probationEndDate: string;
  contractRenewalDate: string;
  skills: readonly SkillAssessment[];
  mentorName: string;
  lastReviewDate: string;
  hrbpName: string;
  tenureText: string;
  bio: string;
  memberStatus: MemberStatus;
}

export const salaryFormatter = new Intl.NumberFormat("zh-CN", {
  minimumFractionDigits: 0,
  maximumFractionDigits: 2,
});

export const CURRENCY_SYMBOL_MAP: Record<CurrencyCode, string> = {
  CNY: "¥",
  USD: "$",
  JPY: "JP¥",
  HKD: "HK$",
};

export const MEMBER_STATUS_META: Record<MemberStatus, { label: string; tone: string }> = {
  ACTIVE: { label: "正式在职", tone: "blue" },
  PROBATION: { label: "试用期中", tone: "amber" },
  REVIEWING: { label: "晋升评审", tone: "purple" },
  TRANSFERRING: { label: "活水转岗", tone: "purple" },
  URGENT_CARE: { label: "重点关注", tone: "red" },
  ALUMNI: { label: "已办理离任", tone: "green" },
};

export const WIDE_EXTRA_FIELDS: readonly string[] = [
  "毕业院校",
  "最高学历",
  "所学专业",
  "从业年限",
  "办公园区",
  "楼层房间",
  "工位编号",
  "考勤排班",
  "休假余额",
  "社保城市",
  "公积金基数",
  "个税起征地",
  "语言能力",
  "资质证书",
  "技术委员会",
  "导师资格",
  "季度 OKR",
  "最近绩效",
  "晋升提名",
  "培训学分",
  "内推人数",
  "专利数量",
  "分享次数",
  "紧急联系人",
  "联系电话",
  "入职体检",
  "保密协议",
  "设备领用",
  "工牌状态",
  "周年纪念日",
];

const TAG_DEFS: Record<string, MemberTag> = {
  fullstack: { id: "fullstack", label: "全栈架构", bg: "#eff6ff", color: "#1d4ed8" },
  mentor: { id: "mentor", label: "技术导师", bg: "#fef2f2", color: "#b91c1c" },
  vip: { id: "vip", label: "核心骨干", bg: "#f5f3ff", color: "#6d28d9" },
  remote: { id: "remote", label: "混合办公", bg: "#ecfdf5", color: "#047857" },
  risk: { id: "risk", label: "合同临期", bg: "#fffbeb", color: "#b45309" },
  bilingual: { id: "bilingual", label: "双语协作", bg: "#fff1f2", color: "#be123c" },
};

const TAG_POOL: readonly (readonly MemberTag[])[] = [
  [TAG_DEFS.fullstack!, TAG_DEFS.bilingual!],
  [TAG_DEFS.mentor!, TAG_DEFS.risk!, TAG_DEFS.remote!],
  [TAG_DEFS.vip!],
  [],
  [TAG_DEFS.fullstack!, TAG_DEFS.vip!, TAG_DEFS.remote!],
  [TAG_DEFS.risk!],
];

const EXPERIENCE_POOL: readonly (readonly WorkExperience[])[] = [
  [
    {
      period: "2023.03 - 至今",
      org: "基础架构组",
      role: "前端架构师",
      project: "组件引擎研发",
      level: "P7",
      location: "上海 · 张江",
    },
  ],
  [
    {
      period: "2021.06 - 2023.11",
      org: "增长研发部",
      role: "资深工程师",
      project: "多端工作台",
      level: "P6",
      location: "杭州 · 西溪",
    },
    {
      period: "2023.12 - 至今",
      org: "体验技术部",
      role: "技术负责人",
      project: "设计系统建设",
      level: "P7",
      location: "上海 · 漕河泾",
    },
  ],
  [
    {
      period: "2019.07 - 2021.05",
      org: "移动中台组",
      role: "研发工程师",
      project: "跨端容器SDK",
      level: "P5",
      location: "北京 · 望京",
    },
    {
      period: "2021.06 - 2024.02",
      org: "数据可视化组",
      role: "高级工程师",
      project: "实时分析大屏",
      level: "P6",
      location: "北京 · 中关村",
    },
    {
      period: "2024.03 - 至今",
      org: "效能工程部",
      role: "研发专家",
      project: "低代码搭建平台",
      level: "P7",
      location: "深圳 · 科兴",
    },
  ],
  [
    {
      period: "2020.04 - 2022.09",
      org: "用户研究组",
      role: "交互设计师",
      project: "企业协作套件",
      level: "P6",
      location: "广州 · 琶洲",
    },
    {
      period: "2022.10 - 至今",
      org: "产品体验中心",
      role: "设计主管",
      project: "B端规范体系",
      level: "P7",
      location: "深圳 · 南山",
    },
  ],
];

const SKILL_POOL: readonly (readonly SkillAssessment[])[] = [
  [
    { category: "TypeScript", score: 94, grade: "A+", endorsements: "8", daysAgo: 3 },
    { category: "Web 性能调优", score: 91, grade: "A", endorsements: "5", daysAgo: 7 },
  ],
  [{ category: "系统架构设计", score: 96, grade: "S", endorsements: "6", daysAgo: 2 }],
  [
    { category: "跨团队沟通", score: 89, grade: "A", endorsements: "4", daysAgo: 12 },
    { category: "工程化规范", score: 92, grade: "A+", endorsements: "7", daysAgo: 15 },
  ],
];

const BIO_POOL = [
  "性格沉稳细心，日常负责核心模块迭代与代码评审，团队协作顺畅可靠。",
  "具备八年大型复杂 Web 应用架构经验，主导过虚拟滚动与高密度表单渲染引擎从零落地，善于拆解性能瓶颈并撰写清晰的技术文档。",
  "热衷于工程效率提升与新人培养，近两年连续担任校招技术导师，指导四位应届生顺利转正成长为骨干开发；擅长用通俗例子讲透复杂系统设计。",
  "长期深耕交互体验与可访问性细节，关注键盘快捷键、辅助阅读与低端设备适配，习惯用真实用户反馈驱动产品打磨。",
  "跨领域背景出身，兼顾前端工程实践与产品业务抽象，能在需求模糊期快速梳理出清晰的数据模型并推动团队落地交付。",
] as const;

const JOB_TITLES = ["高级前端工程师", "架构研发专家", "产品体验设计师", "全栈开发工程师"] as const;
const DEPARTMENTS = [
  "研发中心 - 基础架构组",
  "产品体验 - 交互设计部",
  "效能平台 - 工程工具组",
  "数据智能 - 可视化团队",
  "企业服务 - 核心工作台组",
] as const;
const EMPLOYMENT_TYPES = ["全职正式", "校招菁英", "内部活水", "特聘专家"] as const;
const HIGHLIGHT_BADGES = ["", "季度之星", "导师认证", "十年陈", ""] as const;
const WORK_MODES = ["现场办公", "每周远程两天", "混合协作", "跨城支持"] as const;
const FULL_NAMES = [
  "张伟",
  "李娜",
  "王浩然",
  "陈思雨",
  "刘一凡",
  "赵明轩",
  "孙佳琪",
  "周雨桐",
  "吴志远",
  "郑欣怡",
] as const;
const FULL_NAME_ROMANS = [
  "zhangwei",
  "lina",
  "wanghaoran",
  "chensiyu",
  "liuyifan",
  "zhaomingxuan",
  "sunjiaqi",
  "zhouyutong",
  "wuzhiyuan",
  "zhengxinyi",
] as const;
const SENIORITY_BANDS: readonly SeniorityBand[] = ["SENIOR", "SENIOR", "LEAD", "JUNIOR", "SENIOR"];
const CITIES = ["上海", "杭州", "北京", "深圳", "成都"] as const;
const CURRENCIES: readonly CurrencyCode[] = ["CNY", "CNY", "USD", "JPY", "HKD"];
const MENTOR_GROUPS = ["前端技术委员会", "交互体验评审组", "系统架构专家团", "青年骨干培养营"] as const;
const MENTOR_NAMES = ["林晓峰", "王思雨", "", "陈子轩", "周佳琪", ""] as const;
const HRBP_NAMES = ["杨雪", "赵敏", "黄凯", "孙悦"] as const;
const STATES: readonly MemberStatus[] = [
  "ACTIVE",
  "PROBATION",
  "REVIEWING",
  "TRANSFERRING",
  "ALUMNI",
];

/** 生成贴近真实组织架构与人员档案的高密度宽表数据（共享静态池，保障 50,000 行低内存与极速初始化） */
export function buildPersonRows(rowCount: number): PersonProfileRow[] {
  const rows: PersonProfileRow[] = new Array(rowCount);

  for (let r = 0; r < rowCount; r++) {
    const memberStatus = STATES[r % STATES.length]!;
    const monthlySalary = 16000 + ((r * 373) % 28000);
    const bonusDelta = 1800 + ((r * 137) % 6200);
    const mentorName = MENTOR_NAMES[r % MENTOR_NAMES.length]!;
    const experiences = EXPERIENCE_POOL[r % EXPERIENCE_POOL.length]!;
    const day = String(10 + (r % 18)).padStart(2, "0");
    const month = String(1 + (r % 12)).padStart(2, "0");
    const hour = String(9 + (r % 9)).padStart(2, "0");
    const min = String((r * 7) % 60).padStart(2, "0");
    const nameIdx = r % FULL_NAMES.length;
    const yearTenure = 1 + (r % 9);

    rows[r] = {
      id: r + 1,
      employeeNo: `EMP${String(100001 + r)}`,
      archiveCode: `ARC-${2020 + (r % 7)}-${String(1000 + (r % 8999))}`,
      jobTitle: JOB_TITLES[r % JOB_TITLES.length]!,
      department: DEPARTMENTS[r % DEPARTMENTS.length]!,
      employmentType: EMPLOYMENT_TYPES[r % EMPLOYMENT_TYPES.length]!,
      highlightBadge: HIGHLIGHT_BADGES[r % HIGHLIGHT_BADGES.length]!,
      noticeTag: r % 7 === 0 ? "续签沟通中" : "",
      workMode: WORK_MODES[r % WORK_MODES.length]!,
      tags: TAG_POOL[r % TAG_POOL.length]!,
      experiences,
      email: `${FULL_NAME_ROMANS[nameIdx]}${(r % 90) + 10}@utable.dev`,
      phoneExt: r % 2 === 0 ? `分机 ${4100 + (r % 599)}` : "-",
      fullName: FULL_NAMES[nameIdx]!,
      seniorityBand: SENIORITY_BANDS[r % SENIORITY_BANDS.length]!,
      city: CITIES[r % CITIES.length]!,
      directReports: r % 4 === 0 ? 3 + (r % 12) : 0,
      monthlySalary,
      currency: CURRENCIES[r % CURRENCIES.length]!,
      baseSalary: Math.max(8000, monthlySalary - bonusDelta),
      mentorGroup: MENTOR_GROUPS[r % MENTOR_GROUPS.length]!,
      levelCode: `${experiences[0]!.level}-${100 + (r % 899)}`,
      recruitChannel: r % 4 === 0 ? "内部伯乐推荐" : "社会公开招聘",
      joinDate: `${2026 - yearTenure}-${month}-${day}`,
      probationEndDate: `${2026 - yearTenure + 1}-${month}-${day}`,
      contractRenewalDate: r % 2 === 0 ? `2027-${month}-${day}` : "-",
      skills: memberStatus === "ACTIVE" || memberStatus === "REVIEWING" ? SKILL_POOL[r % SKILL_POOL.length]! : [],
      mentorName,
      lastReviewDate: mentorName ? `2026-${month}-${day} ${hour}:${min}` : "-",
      hrbpName: HRBP_NAMES[r % HRBP_NAMES.length]!,
      tenureText: `${yearTenure} 年 ${(r * 3) % 12} 月`,
      bio: BIO_POOL[r % BIO_POOL.length]!,
      memberStatus,
    };
  }

  return rows;
}

/** 创建一条用于新增档案验证的样本人员 */
export function createManualPersonRow(nextId: number): PersonProfileRow {
  return {
    id: nextId,
    employeeNo: `EMP${String(900000 + nextId)}`,
    archiveCode: `ARC-2026-${String(nextId % 9999).padStart(4, "0")}`,
    jobTitle: "高级前端工程师",
    department: "研发中心 - 基础架构组",
    employmentType: "特聘专家",
    highlightBadge: "新入职",
    noticeTag: "新人引导中",
    workMode: "现场办公",
    tags: [TAG_DEFS.fullstack!, TAG_DEFS.mentor!],
    experiences: EXPERIENCE_POOL[1]!,
    email: `newmember${nextId % 999}@utable.dev`,
    phoneExt: `分机 ${6100 + (nextId % 300)}`,
    fullName: "林致远",
    seniorityBand: "SENIOR",
    city: "上海",
    directReports: 4,
    monthlySalary: 32000,
    currency: "CNY",
    baseSalary: 26500,
    mentorGroup: "前端技术委员会",
    levelCode: "P7-NEW",
    recruitChannel: "团队推荐入职",
    joinDate: "2026-12-11",
    probationEndDate: "2027-03-11",
    contractRenewalDate: "2029-12-11",
    skills: SKILL_POOL[0]!,
    mentorName: "当前负责人",
    lastReviewDate: "2026-12-11 10:30",
    hrbpName: "杨雪",
    tenureText: "0 年 1 月",
    bio: "通过 applyTransaction({ add }) 实时入职的新团队成员，支持直接在表格内编辑姓名、城市与薪资结构并自动适配行高。",
    memberStatus: "PROBATION",
  };
}

export type OrgNodeType = "group" | "dept" | "member";

export interface OrgTreeRow {
  id: string;
  name: string;
  nodeType: OrgNodeType;
  code: string;
  currency: CurrencyCode;
  amount: number;
  taxRate: number;
  settledAmount: number;
  owner: string;
  locked: boolean;
  remark: string;
  children?: OrgTreeRow[];
}

const CENTER_GROUPS = [
  "华东研发中心",
  "华南产品创新中心",
  "华北数据智能中心",
  "西南平台工程中心",
  "基础架构研究院",
  "用户体验设计中心",
  "企业服务产品部",
  "移动与跨端技术部",
  "质量保障与效能部",
  "商业分析与增长部",
  "信息安全合规中心",
  "国际化协作团队",
] as const;

const TEAM_NAMES = [
  "核心引擎研发组",
  "桌面工作台小组",
  "组件规范建设组",
  "交互设计二组",
  "性能与监控小组",
  "全栈应用开发组",
  "数据可视化小组",
  "自动化测试小组",
  "文档与开发者关系",
  "新人导师培养组",
] as const;

const TREE_OWNERS = ["林默", "苏晴", "周扬", "陈安", "赵敏", "陆鸣", "许诺", "沈舟"] as const;
const TREE_CURRENCIES: readonly CurrencyCode[] = ["CNY", "USD", "HKD", "JPY"];
const TREE_MEMBER_ROLES = [
  "前端架构师 · 专注渲染性能",
  "资深全栈工程师 · 热衷代码整洁",
  "交互设计师 · 关注键盘与无障碍",
  "测试开发工程师 · 自动化体系负责人",
] as const;

/**
 * 构建 3 层树形组织人员架构数据（12 个中心 × 10 个小组 × 20 名成员 = 2,532 个节点）
 */
export function buildOrgTreeRows(): OrgTreeRow[] {
  const groups: OrgTreeRow[] = [];

  for (let g = 0; g < CENTER_GROUPS.length; g++) {
    const groupId = `GRP-${String(g + 1).padStart(2, "0")}`;
    const currency = TREE_CURRENCIES[g % TREE_CURRENCIES.length]!;
    const depts: OrgTreeRow[] = [];
    let groupBudget = 0;
    let groupPaid = 0;

    for (let d = 0; d < TEAM_NAMES.length; d++) {
      const deptId = `${groupId}-D${String(d + 1).padStart(2, "0")}`;
      const items: OrgTreeRow[] = [];
      let deptBudget = 0;
      let deptPaid = 0;

      for (let i = 0; i < 20; i++) {
        const itemId = `${deptId}-I${String(i + 1).padStart(3, "0")}`;
        const amount = Number((14500 + ((g * 437 + d * 219 + i * 323) % 18500) + i * 120).toFixed(2));
        const taxRate = Number((0.9 + ((g + d + i) % 5) * 0.08).toFixed(2));
        const settledAmount = Number((amount * (0.78 + ((i + d) % 3) * 0.08)).toFixed(2));
        const locked = g > 0 && d % 3 === 1 && i % 5 === 2;
        const memberName = FULL_NAMES[(g + d + i) % FULL_NAMES.length]!;

        deptBudget += amount;
        deptPaid += settledAmount;

        items.push({
          id: itemId,
          name: `${memberName} (#${g + 1}-${d + 1}-${String(i + 1).padStart(2, "0")})`,
          nodeType: "member",
          code: `MEM-${g + 1}${String(d + 1).padStart(2, "0")}${String(i + 1).padStart(2, "0")}`,
          currency,
          amount,
          taxRate,
          settledAmount,
          owner: TREE_OWNERS[(g + d + i) % TREE_OWNERS.length]!,
          locked,
          remark: locked
            ? "岗位档案冻结归档中，暂不支持批量调整"
            : i % 4 === 0
              ? "支持框选复制 TSV 并粘贴批量调整预算与绩效系数"
              : TREE_MEMBER_ROLES[(g + i) % TREE_MEMBER_ROLES.length]!,
        });
      }

      groupBudget += deptBudget;
      groupPaid += deptPaid;

      depts.push({
        id: deptId,
        name: TEAM_NAMES[d]!,
        nodeType: "dept",
        code: `TEAM-${g + 1}${String(d + 1).padStart(2, "0")}`,
        currency,
        amount: Number(deptBudget.toFixed(2)),
        taxRate: 1.0,
        settledAmount: Number(deptPaid.toFixed(2)),
        owner: TREE_OWNERS[(g + d) % TREE_OWNERS.length]!,
        locked: false,
        remark: `下辖 ${items.length} 位成员，支持整组级联勾选与跨组拖拽调整`,
        children: items,
      });
    }

    groups.push({
      id: groupId,
      name: CENTER_GROUPS[g]!,
      nodeType: "group",
      code: `ORG-${String(g + 1).padStart(2, "0")}`,
      currency,
      amount: Number(groupBudget.toFixed(2)),
      taxRate: 1.05,
      settledAmount: Number(groupPaid.toFixed(2)),
      owner: TREE_OWNERS[g % TREE_OWNERS.length]!,
      locked: false,
      remark: `中心组织汇总节点（共 ${depts.length} 个团队 / 200 位成员）`,
      children: depts,
    });
  }

  return groups;
}
