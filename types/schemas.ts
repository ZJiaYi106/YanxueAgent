import { z } from "zod";
import { GRADE_OPTIONS } from "./project";

export const IntakeFormSchema = z
  .object({
    schoolName: z.string().min(2, "请填写学校名称（至少2个字）"),
    grades: z.array(z.string()).min(1, "请至少选择一个学段年级"),
    studentCount: z.coerce.number().int().min(1, "学生人数需大于0"),
    teacherCount: z.coerce.number().int().min(1, "带队教师人数需大于0"),
    departure: z.string().min(1, "请填写出发地"),
    destination: z.string().min(1, "请填写目的地"),
    startDate: z.string().min(8, "请选择出发日期"),
    endDate: z.string().min(8, "请选择返程日期"),
    days: z.coerce.number().int().min(1, "行程天数至少为1天"),
    courseTheme: z.string().min(1, "请选择课程主线"),
    customTheme: z.string().optional(),
    budgetType: z.enum(["per_person", "total"]),
    budgetAmount: z.coerce.number().positive("请填写有效预算金额"),
    teacherFreeMeal: z.boolean().optional(),
    teacherFreeTicket: z.boolean().optional(),
    teacherFreeMealTicket: z.boolean().optional(),
    teacherFreeTransport: z.boolean().optional(),
    feeNotes: z.string().optional(),
    accommodation: z.string().optional(),
    transport: z.string().optional(),
    dietaryNeeds: z.string().optional(),
    specialStudents: z.string().optional(),
    contactPerson: z.string().optional(),
    remarks: z.string().optional(),
  })
  .refine(
    (data) => {
      if (!data.startDate || !data.endDate) return true;
      return new Date(data.endDate).getTime() >= new Date(data.startDate).getTime();
    },
    {
      message: "返程日期不能早于出发日期",
      path: ["endDate"],
    }
  );

export const IntakeExtractionSchema = z.object({
  intent: z.enum(["start_project", "fill_form", "modify", "ask_question", "chitchat", "other"]),
  extracted: z.object({
    schoolName: z.string().nullable().optional(),
    grades: z.array(z.enum(GRADE_OPTIONS)).nullable().optional(),
    studentCount: z.number().nullable().optional(),
    teacherCount: z.number().nullable().optional(),
    departure: z.string().nullable().optional(),
    destination: z.string().nullable().optional(),
    startDate: z.string().nullable().optional(),
    endDate: z.string().nullable().optional(),
    days: z.number().nullable().optional(),
    courseTheme: z.string().nullable().optional(),
    budgetType: z.enum(["per_person", "total"]).nullable().optional(),
    budgetAmount: z.number().nullable().optional(),
    feeNotes: z.string().nullable().optional(),
    accommodation: z.string().nullable().optional(),
    transport: z.string().nullable().optional(),
    specialNeeds: z.string().nullable().optional(),
    /** 老师餐饮免费政策（用户明确表达时才为 true/false，未提及为 null） */
    teacherFreeMeal: z.boolean().nullable().optional(),
    /** 老师门票免费政策（用户明确表达时才为 true/false，未提及为 null） */
    teacherFreeTicket: z.boolean().nullable().optional(),
    /** 旧版老师餐饮门票合并免费政策（仅兼容历史输入） */
    teacherFreeMealTicket: z.boolean().nullable().optional(),
    /** 老师交通大巴免费政策 */
    teacherFreeTransport: z.boolean().nullable().optional(),
    /** 用户直接给出的分项单价指令（如「门票每人135」→ [{category:"门票",unitPrice:135}]） */
    priceQuotes: z
      .array(
        z.object({
          category: z.string(),
          unitPrice: z.number(),
          /** 计价单位基准：per_person=按人头；per_person_meal=按每人每餐（乘以行程总餐次）；per_day=按天计费（如讲师每天1200，乘以行程天数）；flat=全团一口价（数量1项）；per_unit=按套/辆/间等单位计价 */
          pricingBasis: z.enum(["per_person", "per_person_meal", "per_day", "flat", "per_unit"]),
        })
      )
      .nullable()
      .optional(),
    /** 用户直接给出的数量指令（如「大巴要4辆」「住宿按190间算」→ [{category:"交通",quantity:4,unit:"辆"}]） */
    quantityAdjustments: z
      .array(
        z.object({
          category: z.string(),
          quantity: z.number(),
          unit: z.string().nullable().optional(),
        })
      )
      .nullable()
      .optional(),
    /** 用户指定供应商（如「交通换成青年旅运」「餐饮用杏花楼」） */
    supplierDirectives: z
      .array(
        z.object({
          category: z.string(),
          supplierName: z.string(),
        })
      )
      .nullable()
      .optional(),
    /** 导出格式与排版偏好（如「只要PPT不要Word」「手册竖版」） */
    exportPrefs: z
      .object({
        proposalFormats: z.array(z.enum(["docx", "pptx", "md"])).nullable().optional(),
        handbookFormats: z.array(z.enum(["docx", "pptx", "md"])).nullable().optional(),
        proposalPageLayout: z.enum(["landscape", "portrait", "a5"]).nullable().optional(),
        handbookPageLayout: z.enum(["landscape", "portrait", "a5"]).nullable().optional(),
      })
      .nullable()
      .optional(),
    /** 用户点名想参考的样板/上次方案名称关键词（如「参考上次光明小学的方案」） */
    ragReferenceNames: z.array(z.string()).nullable().optional(),
    /** 自定义主题（courseTheme 为「其他」时的具体内容） */
    customTheme: z.string().nullable().optional(),
    /** 联系人/带队负责人 */
    contactPerson: z.string().nullable().optional(),
    /** 用户要求清空/重置的表单字段键名列表（如「清除除了联系人之外的选填项」「把住宿偏好删掉」） */
    clearFields: z.array(z.string()).nullable().optional(),
  }),
  missingRequired: z.array(z.string()),
  followUpQuestion: z.string(),
});

export const PlannerLLMOutputSchema = z.object({
  summary: z.object({
    title: z.string(),
    positioning: z.string(),
    days: z.number(),
  }),
  objectives: z.array(
    z.object({
      dimension: z.enum(["知识与技能", "过程与方法", "情感态度价值观"]),
      content: z.string(),
    })
  ),
  itinerary: z.array(
    z.object({
      day: z.number(),
      date: z.string(),
      theme: z.string(),
      morning: z.string(),
      afternoon: z.string(),
      evening: z.string().nullable(),
    })
  ),
  courseModules: z.array(
    z.object({
      name: z.string(),
      subjects: z.array(z.string()),
      curriculumLink: z.string(),
      durationMin: z.number(),
      format: z.string(),
      output: z.string(),
    })
  ),
  resourceNeeds: z.array(
    z.object({
      category: z.enum(["基地景点", "住宿", "交通", "餐饮", "讲师导师", "保险", "物料", "其它"]),
      requirement: z.string(),
      quantity: z.string(),
      priority: z.enum(["必需", "建议"]),
    })
  ),
  risks: z.array(
    z.object({
      type: z.string(),
      description: z.string(),
      mitigation: z.string(),
      level: z.enum(["高", "中", "低"]),
    })
  ),
  pendingQuestions: z.array(z.string()),
});

export const ReflectionLLMOutputSchema = z.object({
  score: z.number().min(0).max(100),
  passed: z.boolean(),
  issues: z.array(
    z.object({
      dimension: z.enum(["一致性", "预算", "时间", "安全", "教育性", "完整性", "事实性"]),
      level: z.enum(["error", "warning", "suggestion"]),
      location: z.string(),
      problem: z.string(),
      fix: z.string(),
      autoFixable: z.boolean(),
    })
  ),
  summary: z.string(),
});
