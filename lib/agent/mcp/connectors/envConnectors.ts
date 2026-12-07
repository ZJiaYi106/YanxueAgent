import { ConnectorRuntimeConfig, MapConnector, TravelEstimate, WeatherConnector, WeatherInfo } from "./types";

export class MockWeatherConnector implements WeatherConnector {
  async getWeather(city: string, dateFrom: string, dateTo?: string): Promise<WeatherInfo> {
    const month = dateFrom ? new Date(dateFrom).getMonth() + 1 : 5;
    let seasonDesc = "晴间多云，气候温和适宜户外研学";
    let tempRange = "15℃ ~ 24℃";
    const tips: string[] = ["每日备足每人至少2瓶饮用水", "准备便携雨衣（避免景区内使用长柄尖头伞误伤）"];

    if (month >= 6 && month <= 8) {
      seasonDesc = "夏季气温偏高，午后偶有阵雨或雷阵雨";
      tempRange = "24℃ ~ 35℃";
      tips.push("12:30-14:30优先安排室内博物馆/研学教室课程，严防高温中暑", "随车急救箱配齐藿香正气水、降温冰贴与口服补液盐");
    } else if (month >= 11 || month <= 2) {
      seasonDesc = "冬春季早晚温差较大，空气较干燥";
      tempRange = "-2℃ ~ 10℃";
      tips.push("提醒学生采用洋葱式分层穿衣法，备好保温杯", "关注冬季流感防控，每日晨午晚三次体温监测");
    } else {
      tips.push("春秋研学旺季场馆客流较大，需提前7-10天锁定团队预约通道");
    }

    const holidayInfo =
      (month === 5 && dateFrom.includes("-05-0")) || (month === 10 && dateFrom.includes("-10-0"))
        ? "处于法定小长假前后，高速及热门文博场馆客流高峰，建议错峰08:00前出发"
        : "常规教学周/平季档期，场馆预约与交通通行顺畅";

    return {
      city,
      dateFrom,
      dateTo,
      weatherSummary: `${city}${month ? `${month}月` : ""}历史气候特征：${seasonDesc}`,
      tempRange,
      holidayInfo,
      studyTourTips: tips,
    };
  }
}

const CITY_DISTANCE_KM: Record<string, number> = {
  "上海-杭州": 175,
  "南京-杭州": 270,
  "苏州-杭州": 155,
  "天津-北京": 135,
  "石家庄-北京": 290,
  "郑州-西安": 480,
  "太原-西安": 600,
  "北京-西安": 1080,
  "上海-北京": 1210,
  "广州-北京": 2100,
};

export class MockMapConnector implements MapConnector {
  async estimateTravelTime(
    from: string,
    to: string,
    mode: "大巴" | "高铁" | "飞机" | "步行" = "大巴"
  ): Promise<TravelEstimate> {
    const cleanFrom = from.replace(/市|省/g, "").trim();
    const cleanTo = to.replace(/市|省/g, "").trim();

    if (cleanFrom === cleanTo || to.includes(cleanFrom) || from.includes(cleanTo)) {
      const distanceKm = 24;
      const durationMinutes = mode === "步行" ? 45 : 40;
      return {
        from,
        to,
        mode,
        distanceKm,
        durationMinutes,
        safetyNote: "市内基地转场车程约40分钟，符合单次行车≤2小时安全规范。",
      };
    }

    const pairKey = `${cleanFrom}-${cleanTo}`;
    const revKey = `${cleanTo}-${cleanFrom}`;
    const distanceKm = CITY_DISTANCE_KM[pairKey] || CITY_DISTANCE_KM[revKey] || 420;

    let durationMinutes = 90;
    if (mode === "高铁") {
      durationMinutes = Math.round((distanceKm / 260) * 60) + 30;
    } else if (mode === "飞机") {
      durationMinutes = Math.round((distanceKm / 700) * 60) + 90;
    } else if (mode === "步行") {
      durationMinutes = Math.round((distanceKm / 4) * 60);
    } else {
      durationMinutes = Math.round((distanceKm / 75) * 60);
    }

    const safetyNote =
      mode === "大巴" && distanceKm > 400
        ? `两地相距约 ${distanceKm}km，大巴直达超5小时，强烈建议改乘高铁往返+落地大巴接驳，严格遵守研学安全规范！`
        : mode === "大巴" && durationMinutes > 120
        ? `车程约 ${Math.round((durationMinutes / 60) * 10) / 10} 小时，途中须每2小时进入高速服务区休息不少于20分钟。`
        : `预计 ${mode} 通行约 ${durationMinutes} 分钟，衔接顺畅。`;

    return {
      from,
      to,
      mode,
      distanceKm,
      durationMinutes,
      safetyNote,
    };
  }
}

export function getWeatherConnector(_config?: ConnectorRuntimeConfig): WeatherConnector {
  return new MockWeatherConnector();
}

export function getMapConnector(_config?: ConnectorRuntimeConfig): MapConnector {
  return new MockMapConnector();
}
