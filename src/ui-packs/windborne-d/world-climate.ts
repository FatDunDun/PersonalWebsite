const DAY = 1440;
const DAY_MS = DAY * 60_000;

// Wet paving lingers after the rain. Frost carries over through the night
// after the snow and takes until midmorning to thaw.
type Weather = { cloud: number; rain: number; snow: number; wind: number; frost: number; wetness: number; bearing: number };
const front = (hour: number, cloud: number, rain: number, snow: number, wind: number, frost: number, wetness: number, bearing: number) =>
  { return { minute: hour * 60, cloud, rain, snow, wind, frost, wetness, bearing }; };
const forecast = [
  front(0, .33, 0, 0, .18, .68, .10, -.7),
  front(5.5, .20, 0, 0, .12, .86, .04, -.6),
  front(9, .17, 0, 0, .16, .05, .03, -.42),
  front(15, .24, 0, 0, .20, 0, .03, -.25),
  front(18.5, .22, 0, 0, .26, 0, .04, -.35),
  front(21, .69, 0, 0, .48, 0, .06, -.62),
  front(24, .98, .83, 0, .63, 0, .88, -.76),
  front(27, .92, .55, 0, .90, 0, 1, -1.05),
  front(32, .48, 0, 0, .92, 0, .50, -1.35),
  front(35, .72, 0, 0, .57, .08, .26, -1.55),
  front(37.5, .94, 0, .88, .38, .58, .10, -1.62),
  front(41, .82, 0, .68, .30, .94, .06, -1.4),
  front(44, .43, 0, 0, .19, .87, .06, -1.02),
  front(48, .33, 0, 0, .18, .68, .10, -.7),
];

const previews = {
  dawn: { minute: 6 * 60 + 24, weather: front(0, .24, 0, 0, .16, .08, .04, -.55) },
  day: { minute: 12 * 60 + 20, weather: front(0, .16, 0, 0, .22, 0, .06, -.65) },
  dusk: { minute: 17 * 60 + 32, weather: front(0, .24, 0, 0, .23, 0, .05, -.7) },
  night: { minute: 22 * 60 + 10, weather: front(0, .18, 0, 0, .12, .03, .06, -.72) },
  rain: { weather: front(0, .99, .93, 0, .72, 0, .93, -1.05) },
  snow: { weather: front(0, .80, 0, .91, .37, .94, .12, -1.57) },
  wind: { weather: front(0, .54, 0, 0, 1, 0, .10, -1.1) },
  frost: { weather: front(0, .18, 0, 0, .13, 1, .04, -.78) },
};

export type ClimatePreset = 'auto' | keyof typeof previews;
export type CoastClimate = {
  minute: number;
  daylight: number;
  twilight: number;
  sunX: number;
  sunY: number;
  sunZ: number;
  cloud: number;
  rain: number;
  snow: number;
  wind: number;
  windStrength: number;
  frost: number;
  wetness: number;
  windX: number;
  windZ: number;
};

const wrap = (value: number, period: number) => ((value % period) + period) % period;
const mix = (a: number, b: number, t: number) => a + (b - a) * t;
function smooth(start: number, end: number, value: number) {
  const t = Math.min(1, Math.max(0, (value - start) / (end - start)));
  return t * t * (3 - 2 * t);
}
function mixWeather(out: Weather, from: Weather, to: Weather, t: number) {
  out.cloud = mix(from.cloud, to.cloud, t);
  out.rain = mix(from.rain, to.rain, t);
  out.snow = mix(from.snow, to.snow, t);
  out.wind = mix(from.wind, to.wind, t);
  out.frost = mix(from.frost, to.frost, t);
  out.wetness = mix(from.wetness, to.wetness, t);
  out.bearing = mix(from.bearing, to.bearing, t);
}

function solarPosition(minute: number) {
  const hourAngle = (minute / DAY - .5) * 2 * Math.PI;
  // East is +X, south +Z. Tilt the track south of zenith at noon.
  const latitude = .49;
  const declination = -.08;
  const cosine = Math.cos(hourAngle);
  return {
    x: -Math.cos(declination) * Math.sin(hourAngle),
    y: Math.sin(latitude) * Math.sin(declination) + Math.cos(latitude) * Math.cos(declination) * cosine,
    z: Math.sin(latitude) * Math.cos(declination) * cosine - Math.cos(latitude) * Math.sin(declination),
  };
}

export function createCoastClimate(reducedMotion = false, readClock = () => new Date()) {
  let displayedMinute = 0;
  let selected: ClimatePreset = 'auto';
  let seconds = 0;
  const target = { ...forecast[0] };
  const weather = { ...target };
  const climate = {} as CoastClimate;

  function update(dt: number, immediate = false) {
    seconds += dt;
    const local = readClock();
    const localMinute = local.getHours() * 60 + local.getMinutes() + local.getSeconds() / 60 + local.getMilliseconds() / 60_000;
    const preview = selected === 'auto' ? null : previews[selected];
    const t = immediate || reducedMotion ? 1 : 1 - Math.exp(-dt * 2);
    if (preview && 'minute' in preview && typeof preview.minute === 'number') {
      const difference = wrap(preview.minute - displayedMinute + DAY / 2, DAY) - DAY / 2;
      displayedMinute = t === 1 || Math.abs(difference) < .025 ? preview.minute : wrap(displayedMinute + difference * t, DAY);
    } else {
      displayedMinute = localMinute;
    }
    if (preview) {
      mixWeather(target, preview.weather, preview.weather, 1);
    } else {
      // Index the two-day forecast by civil date so midnight and DST both use the local calendar.
      const localDay = Date.UTC(local.getFullYear(), local.getMonth(), local.getDate()) / DAY_MS;
      const forecastMinute = wrap(localDay, 2) * DAY + localMinute;
      const end = forecast.findIndex(frame => frame.minute > forecastMinute);
      const previous = forecast[end - 1], next = forecast[end];
      mixWeather(target, previous, next, smooth(previous.minute, next.minute, forecastMinute));
    }
    mixWeather(weather, weather, target, t);
    const sun = solarPosition(displayedMinute);
    climate.minute = displayedMinute;
    climate.sunX = sun.x; climate.sunY = sun.y; climate.sunZ = sun.z;
    climate.daylight = smooth(-.105, .44, sun.y);
    climate.twilight = smooth(-.2, -.045, sun.y) * (1 - smooth(.045, .39, sun.y));
    climate.cloud = weather.cloud; climate.rain = weather.rain; climate.snow = weather.snow;
    climate.frost = weather.frost; climate.wetness = weather.wetness;
    const gust = reducedMotion ? .7 : .76 + .15 * Math.sin(seconds * 1.62) + .09 * Math.sin(seconds * 3.7 + 1);
    climate.windStrength = weather.wind;
    climate.wind = weather.wind * gust;
    climate.windX = Math.sin(weather.bearing); climate.windZ = Math.cos(weather.bearing);
    return climate;
  }

  update(0, true);
  return {
    update,
    climate,
    get selected() { return selected; },
    select(preset: ClimatePreset) { selected = preset; },
    viewDirection() {
      if (selected === 'dawn' || selected === 'dusk') {
        const sun = solarPosition(previews[selected].minute);
        return Math.atan2(-sun.x, -sun.z);
      }
      return .92;
    },
  };
}

export function climateReadout(climate: CoastClimate) {
  const minutes = Math.floor(climate.minute);
  const time = `${String(Math.floor(minutes / 60)).padStart(2, '0')}:${String(minutes % 60).padStart(2, '0')}`;
  if (climate.snow > .22) return { time, label: '降雪', icon: 'snowflake' };
  if (climate.rain > .21) return { time, label: '有雨', icon: 'cloud-rain' };
  if (climate.frost > .52) return { time, label: '结霜', icon: 'thermometer-cold' };
  if (climate.windStrength > .65) return { time, label: '大风', icon: 'wind' };
  if (climate.cloud > .61) return { time, label: '阴天', icon: 'cloud' };
  if (climate.sunY < -.12) return { time, label: '夜间', icon: 'moon-stars' };
  if (climate.twilight > .68) {
    return climate.sunX > 0 ? { time, label: '日出', icon: 'sun-horizon' } : { time, label: '日落', icon: 'sun-horizon' };
  }
  return { time, label: '晴朗', icon: 'sun' };
}
