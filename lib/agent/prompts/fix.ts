export const FIX_PROMPT = `请根据质检问题修改产物，只改动与问题相关的部分，其他内容保持原样。
原产物：{{artifact}}
需修复的问题：{{issues}}
输出：修改后的完整产物（与原格式一致），并在末尾附 JSON：{"changes":[{"location":string,"before":string,"after":string}]}`;
