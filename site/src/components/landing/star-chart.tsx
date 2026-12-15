import type { TargetKey } from './data';

// Coordinates are relative to the optical centre of the chart on both devices.
function Star({ x, y, size = 1 }: { readonly x: number; readonly y: number; readonly size?: number }) {
	return <use href="#skylog-star" transform={`translate(${x} ${y}) scale(${size})`} />;
}

function Orion() {
	return (
		<g>
			<ellipse fill="url(#skylog-indigo)" rx="220" ry="90" transform="rotate(-15)" />
			<ellipse fill="url(#skylog-rose)" rx="153" ry="68" transform="rotate(-23)" />
			<path
				d="M-164 79Q-94 50-90 16T-28 3Q4-20 55-25T158-72Q120-14 53-7T-31 30Q-59 22-86 68Z"
				fill="url(#skylog-rose)"
			/>
			<path
				d="M-100-63C-64 6-56-34-20-5C8 15 31-43 114-35Q51-31 18 32T-44 53Q-47-12-100-63Z"
				fill="url(#skylog-indigo)"
			/>
			<path d="M-96 57Q-41-27-12-4C0 9 14-51 101-47Q48-42 41-5Q3-17-8 15T-96 57Z" fill="url(#skylog-blue)" />
			<path d="M-75 7Q-36-10-44-39Q-10-2 3-2Q25-7 61 31Q41 26 30 62T-3 17Q-19-7-75 7Z" fill="url(#skylog-rose)" />
			<g fill="none" strokeLinecap="round" strokeWidth="1.5">
				<path
					d="M-103 58Q-67 6-44 13T-8 8Q14-25 47-31T102-56M-40 40Q-38 13-17 19T9 29"
					stroke="#ffc0ee"
					strokeOpacity=".42"
				/>
				<path d="M-77-30Q-58-8-34-10T6 5Q11 13 41 1T86-13" stroke="#8defff" strokeOpacity=".5" />
			</g>
			<ellipse fill="url(#skylog-ice)" rx="48" ry="23" transform="rotate(-25)" />
			<path
				d="M-62-68L0-79L53-56L19-34L-3-27L-25-20L-62-68M-25-20L-41 53L49 64L19-34M-3-27L0 0L3 17"
				fill="none"
				stroke="white"
				strokeOpacity=".44"
				strokeWidth="1.2"
			/>
			<Star size={1.1} x={-62} y={-68} />
			<Star size={0.52} x={0} y={-79} />
			<Star size={0.84} x={53} y={-56} />
			<Star size={0.76} x={-25} y={-20} />
			<Star size={0.8} x={-3} y={-27} />
			<Star size={0.7} x={19} y={-34} />
			<Star size={0.8} x={-41} y={53} />
			<Star size={1.24} x={49} y={64} />
			<Star size={1.6} x={0} y={0} />
			<Star size={0.5} x={3} y={17} />
		</g>
	);
}

function Jupiter() {
	return (
		<g transform="rotate(-12)">
			<ellipse fill="url(#skylog-rose)" opacity=".53" rx="112" ry="106" />
			<clipPath id="skylog-jupiter">
				<ellipse rx="65" ry="61" />
			</clipPath>
			<g clipPath="url(#skylog-jupiter)">
				<rect fill="#ffe3bb" height="122" width="130" x="-65" y="-61" />
				<path
					d="M-68-65H68V-45Q-6-28-68-46ZM-68-24Q-20-15 1-19T68-21V-9Q-21-3-68-12ZM-68 12C-21 6-9 21 68 9V22Q0 30-68 20ZM-68 38Q0 52 68 37V65H-68Z"
					fill="#ad605a"
				/>
				<path
					d="M-65-39Q0-24 65-38M-65-25Q-47-18 4-21T65-24M-65 4Q-21-1-4 4T65 1M-65 26Q-10 38 65 25M-65 34Q-34 46 65 35"
					fill="none"
					stroke="#dc9d77"
					strokeWidth="4"
				/>
				<path
					d="M-65-51Q4-33 65-51M-65-17Q-34-10-6-15T65-14M-65 17Q-44 15-24 19T65 15M-65 43Q12 57 65 42"
					fill="none"
					stroke="#fff6d6"
					strokeOpacity=".64"
					strokeWidth="2"
				/>
				<ellipse cx="20" cy="21" fill="#ffdb9c" rx="17" ry="9" />
				<ellipse cx="20" cy="21" fill="#ce553b" rx="13" ry="6.5" />
				<path d="M10 22Q15 16 28 21Q18 19 17 23Z" fill="#ffad73" />
				<ellipse fill="url(#skylog-limb)" rx="65" ry="61" />
			</g>
			<g fill="#ffe7cf">
				<circle cx="-141" r="2.6" />
				<circle cx="-98" cy="2" r="1.9" />
				<circle cx="84" cy="-2" r="2.8" />
				<circle cx="167" cy="-3" r="2.2" />
			</g>
		</g>
	);
}

function Moon() {
	return (
		<g>
			<circle fill="url(#skylog-ice)" opacity=".8" r="116" />
			<circle fill="#e8f4ff" r="60" />
			<path
				d="M-49-22Q-43-46-22-39Q-6-33-16-18Q-20-8-7-5L-11 10Q-1 25-20 31L-37 20Q-51 18-49-22ZM2-25Q1-46 27-37L34-23Q53-16 40-6L29-7Q15 8 2-11Z"
				fill="#829cc5"
				opacity=".55"
			/>
			<g fill="#a5bddb" stroke="#fbfcff" strokeOpacity=".5">
				<circle cx="-29" cy="-5" r="9" />
				<circle cx="32" cy="14" r="7" />
				<circle cx="21" cy="27" r="4" />
				<circle cx="-7" cy="38" r="7" />
				<circle cx="-7" cy="-45" r="4" />
				<circle cx="-32" cy="34" r="3" />
			</g>
			<path d="M-33 29L-10 35L-22 13L-7 34L6 5L-4 35L21 30L-4 39L7 55L-8 41L-21 50L-10 39Z" fill="white" opacity=".8" />
			<circle fill="url(#skylog-limb)" opacity=".62" r="60" />
			<path d="M0-60A60 60 0 0 0 0 60A50 60 0 0 1 0-60" fill="#162648" opacity=".84" />
		</g>
	);
}

function Andromeda() {
	return (
		<g transform="rotate(-21)">
			<ellipse fill="url(#skylog-indigo)" rx="188" ry="64" />
			<ellipse fill="url(#skylog-blue)" rx="158" ry="39" />
			{[0, 180].map((angle) => (
				<g key={angle} transform={`rotate(${angle})`}>
					<path
						d="M-149 2C-165-55 119-49 117-7C117 12 33 20-10 12C123 18 103-30 3-30Q-133-31-149 2Z"
						fill="#96bcff"
						opacity=".54"
					/>
					<path d="M-113-2C-74-41 84-24 77-6Q74 5 24 8C113-15-43-34-113-2Z" fill="#181542" opacity=".72" />
					<path
						d="M-129 17C-218-30 68-58 122-15M-101-9C-72-24 44-21 62-8"
						fill="none"
						opacity=".68"
						stroke="#b1eaff"
						strokeDasharray="1 3 2 5"
						strokeWidth="3"
					/>
				</g>
			))}
			<ellipse fill="url(#skylog-rose)" rx="100" ry="24" />
			<ellipse fill="url(#skylog-amber)" rx="64" ry="17" />
			<ellipse fill="url(#skylog-ice)" rx="26" ry="9" />
			<ellipse cx="-79" cy="-51" fill="url(#skylog-amber)" rx="20" ry="9" />
			<Star size={0.72} x={-105} y={14} />
			<Star size={0.6} x={90} y={29} />
		</g>
	);
}

function Pleiades() {
	return (
		<g>
			<ellipse fill="url(#skylog-indigo)" opacity=".75" rx="169" ry="97" />
			{[
				[-85, -22, 1.25],
				[-61, -30, 0.66],
				[-17, -5, 1.8],
				[25, -43, 1.23],
				[48, 9, 1.47],
				[8, 18, 0.92],
				[72, 24, 0.79],
				[50, 46, 1.1],
			].map(([x, y, scale]) => (
				<g key={x} transform={`translate(${x} ${y}) scale(${scale})`}>
					<ellipse fill="url(#skylog-blue)" opacity=".82" rx="43" ry="36" />
					<path d="M-18 42Q8 5-9-31Q5-5 4 2Q19 17 4 45Q13 14 0 11Z" fill="url(#skylog-ice)" opacity=".64" />
					<Star x={0} y={0} />
				</g>
			))}
		</g>
	);
}

const charts = { moon: Moon, jupiter: Jupiter, m42: Orion, m31: Andromeda, m45: Pleiades };
const glows = {
	indigo: ['#9a72ff', '#6951eb'],
	rose: ['#ffaccf', '#ff478f'],
	blue: ['#99f9ff', '#3887ff'],
	ice: ['#ffffff', '#a5e7ff'],
	amber: ['#fffdeb', '#ffba70'],
};

export function StarChart({ target }: { readonly target: TargetKey }) {
	const Chart = charts[target];
	return (
		<g transform="translate(240 94)">
			<defs>
				{Object.entries(glows).map(([name, [core, edge]]) => (
					<radialGradient id={`skylog-${name}`} key={name}>
						<stop stopColor={core} />
						<stop offset=".4" stopColor={edge} stopOpacity=".64" />
						<stop offset="1" stopColor={edge} stopOpacity="0" />
					</radialGradient>
				))}
				<radialGradient cx=".29" cy=".27" id="skylog-limb" r=".76">
					<stop stopColor="#fffdec" stopOpacity=".37" />
					<stop offset=".58" stopColor="#746ba2" stopOpacity=".08" />
					<stop offset="1" stopColor="#141b40" stopOpacity=".92" />
				</radialGradient>
				<g id="skylog-star">
					<circle fill="url(#skylog-ice)" opacity=".72" r="14" />
					<path d="M0-13L1-1L10 0L1 1L0 13L-1 1L-10 0L-1-1Z" fill="white" />
					<circle fill="white" r="2.6" />
				</g>
			</defs>
			<Chart />
		</g>
	);
}
