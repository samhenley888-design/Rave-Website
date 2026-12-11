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
