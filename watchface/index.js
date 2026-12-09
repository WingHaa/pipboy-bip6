// ============================================================================
// 1. IMPORTS
// ============================================================================
import {align, anim_status, createWidget, data_type, prop, show_level, system_status, widget} from "@zos/ui";
import {getScene, SCENE_AOD} from "@zos/app";
import {Calorie, Distance, HeartRate, Step, Time} from "@zos/sensor";
import {launchApp, SYSTEM_APP_SPORT} from "@zos/router";
import {bar, hourNumbers, img, numbers, smallNumbers, transparentButton, weathers, weekdays,} from "./asset.js";

// ============================================================================
// 2. CONFIG — Vault-Boy pose library
// Frames live in assets/390x450-amazfit-bip-6/animation/<path>/anim_<i>.png,
// characters scaled to the original height by assets-repo normalize.py.
// ============================================================================
const PIP_POSES = [
    { path: "walk", x: 157, y: 146, frames: 8 },
    { path: "jump", x: 121, y: 146, frames: 4 },
    { path: "run", x: 123, y: 170, frames: 8 },
    { path: "thumbs_up", x: 136, y: 146, frames: 14 },
    { path: "well_rested", x: 124, y: 146, frames: 25, earlyMorningOnly: true },
];
// fixed list: direct object references instead of find()
const JUMP_POSE = PIP_POSES[1];
const RUN_POSE = PIP_POSES[2];

// ============================================================================
// 3. STATE & HELPERS
// ============================================================================
/** @type {Calorie} */
let calorieSensor;
/** @type {Distance} */
let distanceSensor;
/** @type {HeartRate} */
let heartRateSensor;
/** @type {Step} */
let stepSensor;
let normalCalorieLinearScale;
let normalHeartRateLinearScale;
let normalStepLinearScale;
let normalDistanceLinearScale;
const clock = new Time();

// Vault-Boy pose runtime (widgets registered by buildPoses())
let pipBoyAnimations = [];
let activePose = -1;

function isEarlyMorning() {
    const hour = clock.getHours();
    return hour >= 5 && hour < 9; // 05:00-08:59
}

// ============================================================================
// 4. VAULT-BOY POSES
// ============================================================================

/** Show one pose widget, hide+stop the previous. Resume-time / tap-time only. */
function showPose(index) {
    if (index === activePose) return;
    if (activePose >= 0) {
        pipBoyAnimations[activePose].setProperty(prop.ANIM_STATUS, anim_status.STOP);
        pipBoyAnimations[activePose].setProperty(prop.VISIBLE, false);
    }
    activePose = index;
    pipBoyAnimations[index].setProperty(prop.VISIBLE, true);
    pipBoyAnimations[index].setProperty(prop.ANIM_STATUS, anim_status.START);
}

function randomPose() {
    const pool = PIP_POSES.filter(
        (p, i) => i !== activePose && (!p.earlyMorningOnly || isEarlyMorning())
    );
    if (pool.length === 0) return;
    const chosen = pool[Math.floor(Math.random() * pool.length)];
    showPose(PIP_POSES.indexOf(chosen));
}

// HR pin: at wake, express current HR as % of today's top HR.
// >=90% of top (and >=110 bpm) -> run; >=70% (and >=90 bpm) -> jump; else random.
function hrPinnedPose() {
    const last = heartRateSensor.getLast();
    const summary = heartRateSensor.getDailySummary();
    const top = summary ? summary.maximum.hr_value : 0;
    if (!last || !top) return null;
    const pct = last / top;
    if (pct >= 0.9 && last >= 110) return RUN_POSE;
    if (pct >= 0.7 && last >= 90) return JUMP_POSE;
    return null;
}

// ============================================================================
// 5. SCALE DRAWING
// ============================================================================

/**
 * @param {number} progress
 * @param {HmWearableProgram.DeviceSide.HmUI.IHmUIWidget} calorieWidget
 */
function calorieScale(progress, calorieWidget) {
    const baseX = 67;
    const baseY = 182;
    const maxLength = 48;
    const lineWidth = 6;
    let length = maxLength * progress;
    let drawX = baseX;
    let drawW = length;

    if (length < 0) {
        drawW = -length;
        drawX = baseX - drawW;
    }

    calorieWidget.setProperty(prop.MORE, {
        x: drawX,
        y: baseY,
        w: drawW,
        h: lineWidth,
        color: 0xff00fe86,
    });
}

/**
 * @param {number} progress
 * @param {HmWearableProgram.DeviceSide.HmUI.IHmUIWidget} heartRateWidget
 */
function heartRateScale(progress, heartRateWidget) {
    const baseX = 67;
    const baseY = 240;
    const maxLength = 48;
    const lineWidth = 8;
    let length = maxLength * progress;
    let drawX = baseX;
    let drawW = length;

    if (length < 0) {
        drawW = -length;
        drawX = baseX - drawW;
    }

    heartRateWidget.setProperty(prop.MORE, {
        x: drawX,
        y: baseY,
        w: drawW,
        h: lineWidth,
        color: 0xff63da81,
    });
}

/**
 * @param {number} progress
 * @param {HmWearableProgram.DeviceSide.HmUI.IHmUIWidget} stepWidget
 */
function stepScale(progress, stepWidget) {
    const startX = 176;
    const startY = 369;
    const totalLength = 69;
    const lineWidth = 7;
    progress = Math.max(-1, Math.min(1, progress));

    const length = totalLength * Math.abs(progress);
    const drawX = progress >= 0 ? startX : startX - length;

    stepWidget.setProperty(prop.MORE, {
        x: drawX,
        y: startY,
        w: length,
        h: lineWidth,
        color: 0xff24db64,
    });
}

/**
 * @param {number} progress
 * @param {HmWearableProgram.DeviceSide.HmUI.IHmUIWidget} distanceWidget
 */
function distanceScale(progress, distanceWidget) {
    const baseX = 65;
    const baseY = 305;
    const maxLength = 50;
    const lineWidth = 9;
    progress = Math.max(0, Math.min(1, progress));

    distanceWidget.setProperty(prop.MORE, {
        x: baseX,
        y: baseY,
        w: maxLength * progress,
        h: lineWidth,
        color: 0xff63da81,
    });
}

// ============================================================================
// 6. DATA UPDATES (event-driven — no timers)
// ============================================================================

function updateScale() {
    if (getScene() === SCENE_AOD) return;

    // Calorie scale
    if (calorieSensor && normalCalorieLinearScale) {
        const progress = calorieSensor.getTarget()
            ? Math.min(calorieSensor.getCurrent() / calorieSensor.getTarget(), 1)
            : 0;
        calorieScale(progress, normalCalorieLinearScale);
    }

    // Heart rate scale
    if (heartRateSensor && normalHeartRateLinearScale) {
        const currentHR = heartRateSensor.getLast();
        const restingHR = heartRateSensor.getResting();

        const heartRateSummary = heartRateSensor.getDailySummary();
        let maxHeartRate = 0;
        if (heartRateSummary) {
            maxHeartRate = heartRateSummary.maximum.hr_value;
        }

        const denominator = maxHeartRate - restingHR;
        let progress =
            denominator > 0 ? (currentHR - restingHR) / denominator : 0;

        progress = Math.max(0, Math.min(1, progress));
        heartRateScale(progress, normalHeartRateLinearScale);
    }

    // Step scale
    if (stepSensor && normalStepLinearScale) {
        const progress = stepSensor.getTarget()
            ? Math.min(stepSensor.getCurrent() / stepSensor.getTarget(), 1)
            : 0;
        stepScale(progress, normalStepLinearScale);
    }

    // Distance scale: Zepp OS has no distance goal, so derive it from the step goal
    // (~0.7 m per step). The sim has no distance data — when the sensor reads 0, the
    // value is approximated from current steps so the bar is visible there too.
    // shortcut: fallback uses steps*0.7m on hardware when distance reads 0 (early morning);
    // tighten if it misrepresents real distance.
    if (distanceSensor && normalDistanceLinearScale) {
        const raw = distanceSensor.getCurrent();
        const meters = raw >= 100 ? raw : raw * 1000; // undocumented unit: >=100 => meters, else km
        const strideMeters = 0.7;
        const goalMeters = stepSensor.getTarget() ? stepSensor.getTarget() * strideMeters : 7000;
        const effectiveMeters = meters || stepSensor.getCurrent() * strideMeters;
        console.log("[pipboy] distance raw:", raw, "effective:", effectiveMeters, "goal:", goalMeters);
        const progress = Math.min(effectiveMeters / goalMeters, 1);
        distanceScale(progress, normalDistanceLinearScale);
    }
}

// ============================================================================
// 7. LAYOUT — widget construction (order preserved: it defines z-stacking)
// ============================================================================

/** Register the five pose animations, hidden; show an initial random pose. */
function buildPoses() {
    pipBoyAnimations = PIP_POSES.map((pose) =>
        createWidget(widget.IMG_ANIM, {
            x: pose.x,
            y: pose.y,
            anim_path: "animation/" + pose.path, // loads animation/<path>/anim_0..n-1.png
            anim_ext: "png",
            anim_prefix: "anim",
            anim_fps: 10,
            anim_size: pose.frames,
            repeat_count: 0,
            anim_repeat: true,
            anim_status: anim_status.STOP,
            show_level: show_level.ONLY_NORMAL,
        })
    );
    pipBoyAnimations.forEach((w) => w.setProperty(prop.VISIBLE, false));
    randomPose();
}

function buildVitals() {
    // weather text + icon, UV index
    createWidget(widget.TEXT_IMG, {
        x: 306,
        y: 73,
        font_array: numbers,
        padding: false,
        h_space: 0,
        unit_sc: img("0023.png"),
        unit_tc: img("0023.png"),
        unit_en: img("0023.png"),
        negative_image: img("0021.png"),
        align_h: align.LEFT,
        type: data_type.WEATHER_CURRENT,
        show_level: show_level.ONLY_NORMAL,
    });

    createWidget(widget.IMG_LEVEL, {
        x: 170,
        y: 126,
        image_array: bar,
        image_length: 6,
        type: data_type.UVI,
        show_level: show_level.ONLY_NORMAL,
    });

    createWidget(widget.IMG_LEVEL, {
        x: 274,
        y: 73,
        image_array: weathers,
        image_length: 29,
        type: data_type.WEATHER_CURRENT,
        show_level: show_level.ONLY_NORMAL,
    });

    // battery
    createWidget(widget.TEXT_IMG, {
        x: 299,
        y: 374,
        font_array: smallNumbers,
        padding: false,
        h_space: -3,
        align_h: align.LEFT,
        type: data_type.BATTERY,
        show_level: show_level.ONLY_NORMAL,
    });

    createWidget(widget.IMG, {
        x: 279,
        y: 375,
        src: img("0035.png"),
        show_level: show_level.ONLY_NORMAL,
    });

    // calories
    if (getScene() !== SCENE_AOD) {
        normalCalorieLinearScale = createWidget(widget.FILL_RECT);
    }

    calorieSensor = new Calorie();
    calorieSensor.onChange(updateScale);

    createWidget(widget.TEXT_IMG, {
        x: 6,
        y: 168,
        font_array: smallNumbers,
        padding: false,
        h_space: -3,
        align_h: align.RIGHT,
        type: data_type.CAL,
        show_level: show_level.ONLY_NORMAL,
    });

    // heart rate
    if (getScene() !== SCENE_AOD) {
        normalHeartRateLinearScale = createWidget(widget.FILL_RECT);
    }

    heartRateSensor = new HeartRate();
    heartRateSensor.onLastChange(updateScale);

    createWidget(widget.TEXT_IMG, {
        x: 18,
        y: 228,
        font_array: smallNumbers,
        padding: false,
        h_space: -3,
        align_h: align.RIGHT,
        type: data_type.HEART,
        show_level: show_level.ONLY_NORMAL,
    });

    // distance
    createWidget(widget.TEXT_IMG, {
        x: 15,
        y: 292,
        w: 58,
        font_array: smallNumbers,
        padding: false,
        h_space: -3,
        unit_sc: img("0033.png"),
        unit_tc: img("0033.png"),
        unit_en: img("0033.png"),
        dot_image: img("0034.png"),
        align_h: align.RIGHT,
        type: data_type.DISTANCE,
        show_level: show_level.ONLY_NORMAL,
    });

    // distance scale track + fill (bar grows with distance walked)
    createWidget(widget.IMG, {
        x: 62,
        y: 305,
        src: img("0046.png"),
        show_level: show_level.ONLY_NORMAL,
    });

    if (getScene() !== SCENE_AOD) {
        normalDistanceLinearScale = createWidget(widget.FILL_RECT);
    }

    distanceSensor = new Distance();
    distanceSensor.onChange(updateScale);

    // steps
    if (getScene() !== SCENE_AOD) {
        normalStepLinearScale = createWidget(widget.FILL_RECT);
    }

    stepSensor = new Step();
    stepSensor.onChange(updateScale);

    createWidget(widget.TEXT_IMG, {
        x: 179,
        y: 380,
        font_array: smallNumbers,
        padding: false,
        h_space: -3,
        align_h: align.CENTER_H,
        type: data_type.STEP,
        show_level: show_level.ONLY_NORMAL,
    });
}

function buildStatusAndClock() {
    // status icons: lock / do-not-disturb / bluetooth / alarm
    createWidget(widget.IMG_STATUS, {
        x: 351,
        y: 323,
        src: img("0055.png"),
        type: system_status.LOCK,
        show_level: show_level.ONLY_NORMAL,
    });

    createWidget(widget.IMG_STATUS, {
        x: 276,
        y: 323,
        src: img("0054.png"),
        type: system_status.DISTURB,
        show_level: show_level.ONLY_NORMAL,
    });

    createWidget(widget.IMG_STATUS, {
        x: 371,
        y: 323,
        src: img("0067.png"),
        type: system_status.DISCONNECT,
        show_level: show_level.ONLY_NORMAL,
    });

    createWidget(widget.IMG_STATUS, {
        x: 299,
        y: 323,
        src: img("0052.png"),
        type: system_status.CLOCK,
        show_level: show_level.ONLY_NORMAL,
    });

    // week day
    createWidget(widget.IMG_WEEK, {
        x: -7,
        y: 104,
        week_en: weekdays,
        week_tc: weekdays,
        week_sc: weekdays,
        show_level: show_level.ONLY_NORMAL,
    });

    // date (normal scene)
    createWidget(widget.IMG_DATE, {
        year_startX: 100,
        year_startY: 69,
        year_sc_array: numbers,
        year_tc_array: numbers,
        year_en_array: numbers,
        year_zero: 1,
        year_space: -4,
        year_align: align.LEFT,
        year_is_character: false,
        show_level: show_level.ONLY_NORMAL,
    });

    createWidget(widget.IMG_DATE, {
        day_startX: 36,
        day_startY: 69,
        day_sc_array: numbers,
        day_tc_array: numbers,
        day_en_array: numbers,
        day_zero: 1,
        day_space: -3,
        day_align: align.LEFT,
        day_is_character: false,
        show_level: show_level.ONLY_NORMAL,
    });

    createWidget(widget.IMG_DATE, {
        month_startX: 69,
        month_startY: 69,
        month_sc_array: numbers,
        month_tc_array: numbers,
        month_en_array: numbers,
        month_zero: 1,
        month_space: -5,
        month_align: align.LEFT,
        month_is_character: false,
        show_level: show_level.ONLY_NORMAL,
    });

    // am/pm + clock digits (normal scene)
    createWidget(widget.IMG_TIME, {
        am_x: 313,
        am_y: 305,
        am_sc_path: img("0024.png"),
        am_en_path: img("0024.png"),
        pm_x: 313,
        pm_y: 305,
        pm_sc_path: img("0025.png"),
        pm_en_path: img("0025.png"),
        show_level: show_level.ONLY_NORMAL,
    });

    createWidget(widget.IMG_TIME, {
        hour_startX: 272,
        hour_startY: 125,
        hour_array: hourNumbers,
        hour_zero: 1,
        hour_space: 0,
        hour_align: align.LEFT,

        minute_startX: 272,
        minute_startY: 221,
        minute_array: hourNumbers,
        minute_zero: 1,
        minute_space: 0,
        minute_follow: 0,
        minute_align: align.LEFT,

        show_level: show_level.ONLY_NORMAL,
    });
}

function buildAod() {
    // date
    createWidget(widget.IMG_DATE, {
        year_startX: 199,
        year_startY: 92,
        year_sc_array: numbers,
        year_tc_array: numbers,
        year_en_array: numbers,
        year_zero: 1,
        year_space: -4,
        year_align: align.LEFT,
        year_is_character: false,
        show_level: show_level.ONAL_AOD,
    });

    createWidget(widget.IMG_DATE, {
        day_startX: 138,
        day_startY: 92,
        day_sc_array: numbers,
        day_tc_array: numbers,
        day_en_array: numbers,
        day_zero: 1,
        day_space: -3,
        day_align: align.LEFT,
        day_is_character: false,
        show_level: show_level.ONAL_AOD,
    });

    createWidget(widget.IMG_DATE, {
        month_startX: 170,
        month_startY: 92,
        month_sc_array: numbers,
        month_tc_array: numbers,
        month_en_array: numbers,
        month_zero: 1,
        month_space: -5,
        month_align: align.LEFT,
        month_is_character: false,
        show_level: show_level.ONAL_AOD,
    });

    // am/pm + clock digits
    createWidget(widget.IMG_TIME, {
        am_x: 175,
        am_y: 316,
        am_sc_path: img("0024.png"),
        am_en_path: img("0024.png"),
        pm_x: 175,
        pm_y: 316,
        pm_sc_path: img("0025.png"),
        pm_en_path: img("0025.png"),
        show_level: show_level.ONAL_AOD,
    });

    createWidget(widget.IMG_TIME, {
        hour_startX: 143,
        hour_startY: 128,
        hour_array: hourNumbers,
        hour_zero: 1,
        hour_space: 0,
        hour_align: align.LEFT,

        minute_startX: 143,
        minute_startY: 226,
        minute_array: hourNumbers,
        minute_zero: 1,
        minute_space: 0,
        minute_follow: 0,
        minute_align: align.LEFT,

        show_level: show_level.ONAL_AOD,
    });

    // AOD dimmer overlay
    createWidget(widget.IMG, {
        x: 0,
        y: 0,
        src: img("IMG_0708.png"),
        show_level: show_level.ONAL_AOD,
    });
}

function buildInteractions() {
    createWidget(widget.WIDGET_DELEGATE, {
        resume_call: function () {
            updateScale();
            // resume-only mutation: decide the pose once while the face redraws
            const pinned = hrPinnedPose();
            if (pinned) {
                showPose(PIP_POSES.indexOf(pinned));
            } else {
                randomPose();
            }
        },
        pause_call: function () {
            if (activePose >= 0) {
                pipBoyAnimations[activePose].setProperty(prop.ANIM_STATUS, anim_status.STOP);
            }
        },
    });

    // tap the Pip to cycle poses
    createWidget(widget.BUTTON, {
        x: 92,
        y: 146,
        w: 243,
        h: 179,
        press_src: transparentButton,
        normal_src: transparentButton,
        click_func: () => {
            randomPose();
        },
    });

    // bottom-left corner: open the Sport app
    createWidget(widget.BUTTON, {
        x: 0,
        y: 325,
        w: 150,
        h: 100,
        press_src: transparentButton,
        normal_src: transparentButton,
        click_func: () => {
            launchApp({
                appId: SYSTEM_APP_SPORT,
                native: true,
            });
        },
    });
}

function buildBackground() {
    createWidget(widget.IMG, {
        x: 0,
        y: 0,
        w: 390,
        h: 450,
        src: img("0000.png"),
        show_level: show_level.ONLY_NORMAL,
    });
}

// ============================================================================
// 8. LIFECYCLE
// ============================================================================

WatchFace({
    onInit() {
    },

    build() {
        buildBackground();
        buildPoses();
        buildVitals();
        buildStatusAndClock();
        buildAod();
        buildInteractions();
    },

    onDestroy() {
        calorieSensor?.offChange();
        heartRateSensor?.offLastChange();
        stepSensor?.offChange();
        distanceSensor?.offChange();
    },
});
