export const RESOURCE_PROMPT = `根据规划清单的资源需求和工具返回的候选资源，完成资源匹配与预算测算。

规划清单：{{plan_json}}
需求表单：{{form_json}}
商库返回：{{supplier_results}}
知识库返回：{{kb_results}}

要求：
1. 每类资源推荐 1 个首选 + 1-2 个备选，说明推荐理由（容量、距离、资质、价格、与课程的契合度）。
2. 校验容量是否满足人数、日期是否可用、资质是否齐全（研学基地资质、旅游车营运资质、餐饮卫生许可等）。
3. 预算分项：交通、住宿、餐饮、门票/场地、课程与讲师、保险、物料、导游/研学导师服务费、管理费、税费、不可预见费(3%-5%)。
4. 对比用户预算：超支时给出 3 条可执行的降本方案并量化节省金额；结余时给出 2 条品质提升建议。
5. 价格只能来自商库返回，无报价的项标注 "priceSource":"estimate" 并说明估算依据。

只输出 JSON：
{
  "selections": [{ "category": string, "primary": SupplierRef, "alternatives": SupplierRef[], "reason": string, "checks": { "capacity": boolean, "availability": boolean, "qualification": boolean } }],
  "budget": { "items": [{ "name": string, "unitPrice": number, "quantity": number, "unit": string, "subtotal": number, "priceSource": "supplier|estimate", "note": string }],
              "total": number, "perPerson": number, "userBudget": number, "diff": number },
  "suggestions": [{ "type": "降本|提质", "content": string, "impact": number }]
}`;
