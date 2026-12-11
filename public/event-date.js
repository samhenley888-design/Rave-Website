// Money text that never shows $NaN: missing or invalid amounts read as TBD.
export const moneyText=cents=>Number.isFinite(cents)?`$${(cents/100).toFixed(2)} USD`:'TBD';
export const eventText=value=>typeof value==='string'&&value.trim()?value.trim():'TBD';
export function formatEventDate(day,time){
 if(!/^\d{4}-\d{2}-\d{2}$/.test(day)||!/^\d{2}:\d{2}$/.test(time))throw Error('Choose an event date and start time.');
 const [year,month,date]=day.split('-').map(Number),[hour,minute]=time.split(':').map(Number);
 const calendar=new Date(`${day}T12:00:00Z`);
 if(year<2000||year>2100||Number.isNaN(calendar.getTime())||calendar.toISOString().slice(0,10)!==day||hour>23||minute>59)throw Error('Choose a valid event date and start time.');
 const label=new Intl.DateTimeFormat('en-US',{weekday:'long',month:'long',day:'numeric',year:'numeric',timeZone:'UTC'}).format(calendar);
 return `${label} at ${hour%12||12}:${String(minute).padStart(2,'0')} ${hour>=12?'PM':'AM'} Central Time`;
}
// Per-field TBD. Each of date, time, venue, age and price can be announced or "TBD" on its own.
export const TBD_FIELDS=['date','time','venue','age','price'];
// Saved settings from before per-field TBD only had the all-or-nothing detailsTbd flag: if it was on, every field starts TBD.
export function tbdFlags(saved={}){
 const legacy=saved.detailsTbd===true,flags={};
 for(const field of TBD_FIELDS){const key=`${field}Tbd`;flags[key]=saved[key]===undefined?legacy:saved[key]===true;}
 return flags;
}
export function formatEventDay(day){
 if(!/^\d{4}-\d{2}-\d{2}$/.test(day||''))throw Error('Choose an event date.');
 const calendar=new Date(`${day}T12:00:00Z`),year=Number(day.slice(0,4));
 if(year<2000||year>2100||Number.isNaN(calendar.getTime())||calendar.toISOString().slice(0,10)!==day)throw Error('Choose a valid event date.');
 return new Intl.DateTimeFormat('en-US',{weekday:'long',month:'long',day:'numeric',year:'numeric',timeZone:'UTC'}).format(calendar);
}
export function formatClock(time){
 if(!/^\d{2}:\d{2}$/.test(time||''))throw Error('Choose a valid time.');
 const [hour,minute]=time.split(':').map(Number);
 if(hour>23||minute>59)throw Error('Choose a valid time.');
 return `${hour%12||12}:${String(minute).padStart(2,'0')} ${hour>=12?'PM':'AM'}`;
}
// "Doors 8:00 PM – End 2:00 AM Central Time". The end time is optional.
export function formatEventTimes(doors,end){
 if(!end)return `${formatClock(doors)} Central Time`;
 return `Doors ${formatClock(doors)} – End ${formatClock(end)} Central Time`;
}
// Text for the combined "when" line: the real date and/or time, or TBD for whichever is not announced.
export function whenText(dayLabel,timeLabel,dateTbd,timeTbd){
 const day=dateTbd?'TBD':eventText(dayLabel),time=timeTbd?'TBD':eventText(timeLabel);
 if(dateTbd&&timeTbd)return 'TBD';
 if(timeTbd)return dayLabel?`${day} at TBD`:'TBD';
 if(dateTbd)return timeLabel||time!=='TBD'?`TBD at ${time}`:'TBD';
 return dayLabel&&timeLabel?`${day} at ${time}`:eventText(dayLabel||timeLabel);
}
