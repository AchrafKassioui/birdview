////////////////////////////////////////////////////////////////////////
//
// Birdview.js
// 3.0.0
// Current version: 28 Nov 2026
// First version: 20 May 2017
//
// www.achrafkassioui.com/birdview/
//
// Copyright (C) 2017 Achraf Kassioui
//
// This program is free software: you can redistribute it and/or modify
// it under the terms of the GNU General Public License as published by
// the Free Software Foundation, either version 3 of the License, or any
// later version.
//
// This program is distributed in the hope that it will be useful,
// but WITHOUT ANY WARRANTY; without even the implied warranty of
// MERCHANTABILITY or FITNESS FOR A PARTICULAR PURPOSE.  See the
// GNU General Public License for more details.
//
// https://www.gnu.org/licenses/gpl-3.0.en.html
//
////////////////////////////////////////////////////////////////////////

(function(root, factory){
    if(typeof define === 'function' && define.amd){
        define([], function(){
            return factory(root);
        });
    }else if(typeof exports === 'object'){
        module.exports = factory(root);
    }else{
        root.birdview = factory(root);
    }
})(typeof global !== 'undefined' ? global : typeof window !== 'undefined' ? window : this, function(window){
    'use strict';

    ////////////////////////////////////////////////////////////////////////
    //
    // How it works
    //
    // The map is the <body>, scaled with a CSS transform, scrolled by the browser.
    // The <body> has three layouts:
    //   page    in the flow, as the page is
    //   flight  fixed to the window while zooming
    //   map     absolute, so the document is as tall as the scaled page
    //
    ////////////////////////////////////////////////////////////////////////

    var birdview = {};
    var settings;

    var html = document.documentElement;
    var body = document.body;
    var overlay;
    var button;
    var titles;

    var layout = 'page';
    // On, or turning on
    var scaled = false;
    var watcher = null;

    // The page as it is, measured when turning on
    var page = { top: 0, left: 0, width: '', offsetWidth: 0, below: 0, windowWidth: 0 };

    // Fade animations of fixed elements
    var fades = [];

    // From turning on until fully zoomed back in. Used by the callbacks
    var away = false;

    // When Birdview last turned on
    var turned_on_at = 0;

    // The <body>'s transform: from the window's corner in flight, from the document's on the map
    var spring = {
        now: { scale: 1, x: 0, y: 0 },
        speed: { scale: 0, x: 0, y: 0 },
        target: { scale: 1, x: 0, y: 0 },
        animations: []
    };

    // The map's transform at rest
    var map = null;

    var touch = {
        startX: 0,
        startY: 0,
        startSpan: 0,
        pinch: null,
        zoomed: false,
        count: 0,
        began: 0,
        moved: false
    };

    var supports = 'ResizeObserver' in window && 'closest' in Element.prototype;

    ////////////////////////////////////////////////////////////////////////
    //
    // Default settings
    //
    ////////////////////////////////////////////////////////////////////////

    var defaults = {
        shortcut: 90,           // Z
        button: true,
        button_text: 'Zoom Out',
        adaptive_button: true,  // light-on-dark button over dark content
        overlay: true,
        overlay_transition: 0.3,    // overlay fade, in seconds
        margin: 8,              // space around the overlay, in pixels
        stiffness: 1000,        // zoom spring. 0 turns the animation off
        origin_X: 50,           // map position: 0 left, 50 center, 100 right
        zoom: 0.25,             // map scale
        titles: true,           // titles beside the map, from data-birdview-title
        fade_fixed: true,       // fade out fixed elements while on
        callback_start: null,
        callback_end: null,
        touch: true
    };

    ////////////////////////////////////////////////////////////////////////
    //
    // Button
    //
    ////////////////////////////////////////////////////////////////////////

    function createButton(){
        button = document.createElement('button');
        button.type = 'button';
        button.innerText = settings.button_text;
        button.id = 'birdview_auto_generated_button';
        button.classList.add('birdview_toggle');
        html.appendChild(button);
        if(settings.adaptive_button) followBackdrop();
    }

    // Adaptive button: reads the background under it
    var backdropWatcher = null;
    var backdropFrame = 0;

    function isDark(color){
        var parts = color.match(/[\d.]+/g);
        if(!parts || parts.length < 3) return null;
        if(parts.length > 3 && Number(parts[3]) < 0.5) return null;
        var luminance = (0.2126 * parts[0] + 0.7152 * parts[1] + 0.0722 * parts[2]) / 255;
        return luminance < 0.4;
    }

    function updateBackdrop(){
        backdropFrame = 0;
        if(!button || scaled) return;
        var box = button.getBoundingClientRect();
        var stack = document.elementsFromPoint(box.left + box.width / 2, box.top + box.height / 2);
        var dark = false;
        for(var i = 0; i < stack.length; i++){
            if(stack[i] === button || (overlay && overlay.contains(stack[i]))) continue;
            var found = isDark(getComputedStyle(stack[i]).backgroundColor);
            if(found !== null){
                dark = found;
                break;
            }
        }
        button.classList.toggle('birdview_on_dark', dark);
    }

    function checkBackdrop(){
        if(!backdropFrame) backdropFrame = requestAnimationFrame(updateBackdrop);
    }

    function followBackdrop(){
        backdropWatcher = new MutationObserver(checkBackdrop);
        backdropWatcher.observe(html, {attributes: true, attributeFilter: ['class', 'style']});
        backdropWatcher.observe(body, {attributes: true, attributeFilter: ['class', 'style']});
        window.addEventListener('scroll', checkBackdrop, {passive: true});
        window.addEventListener('resize', checkBackdrop);
        window.addEventListener('load', checkBackdrop);
        document.addEventListener('transitionend', checkBackdrop);
        checkBackdrop();
    }

    function unfollowBackdrop(){
        if(backdropWatcher) backdropWatcher.disconnect();
        backdropWatcher = null;
        cancelAnimationFrame(backdropFrame);
        backdropFrame = 0;
        window.removeEventListener('scroll', checkBackdrop, {passive: true});
        window.removeEventListener('resize', checkBackdrop);
        window.removeEventListener('load', checkBackdrop);
        document.removeEventListener('transitionend', checkBackdrop);
    }

    ////////////////////////////////////////////////////////////////////////
    //
    // Overlay
    //
    ////////////////////////////////////////////////////////////////////////

    function createOverlay(){
        overlay = document.createElement('div');
        overlay.id = 'birdview_auto_generated_overlay';
        overlay.style.setProperty('--birdview-fade', settings.overlay_transition + 's');
        overlay.style.setProperty('--birdview-margin', settings.margin + 'px');
        html.appendChild(overlay);
    }

    function showOverlay(){
        if(!overlay) return;
        overlay.classList.remove('fading');
        overlay.classList.add('show');
        overlay.replaceChildren();

        var header = document.createElement('div');
        header.className = 'birdview_header';
        var h1 = document.createElement('h1');
        h1.innerText = 'Birdview';
        header.appendChild(h1);
        var close = document.createElement('button');
        close.type = 'button';
        close.innerText = 'X';
        close.classList.add('birdview_toggle');
        header.appendChild(close);
        overlay.appendChild(header);

        var home = document.createElement('a');
        home.href = '/';
        home.innerText = 'Home';
        overlay.appendChild(home);
        if(location.pathname != '/'){
            overlay.appendChild(document.createTextNode('/'));
            var here = document.createElement('a');
            here.href = window.location.href;
            here.innerText = document.title;
            overlay.appendChild(here);
        }

        var help = document.createElement('span');
        help.innerText = 'Press Z to toggle';
        overlay.appendChild(help);
    }

    function fadeOverlay(){
        if(!overlay) return;
        overlay.replaceChildren();
        overlay.classList.add('fading');
    }

    function hideOverlay(){
        if(!overlay) return;
        overlay.classList.remove('show', 'fading');
        overlay.replaceChildren();
    }

    function removeInterface(){
        unfollowBackdrop();
        if(button) button.remove();
        if(overlay) overlay.remove();
        removeTitles();
        button = null;
        overlay = null;
    }

    ////////////////////////////////////////////////////////////////////////
    //
    // Section titles
    //
    ////////////////////////////////////////////////////////////////////////

    var titlesFrame = 0;

    function showTitles(){
        titlesFrame = 0;
        if(!settings.titles || layout !== 'map') return;
        if(!titles){
            titles = document.createElement('div');
            titles.id = 'birdview_auto_generated_titles';
            titles.setAttribute('aria-hidden', 'true');
            titles.style.setProperty('--birdview-fade', settings.overlay_transition + 's');
            html.appendChild(titles);
        }
        titles.replaceChildren();
        titles.classList.remove('fading');
        var gap = settings.margin + 12;
        var width = page.left + spring.now.x - gap * 2;
        if(width < 24) return;
        var marked = body.querySelectorAll('[data-birdview-title]');
        for(var i = 0; i < marked.length; i++){
            var text = marked[i].getAttribute('data-birdview-title');
            if(!text || !marked[i].getClientRects().length) continue;
            var title = document.createElement('div');
            title.className = 'birdview_title';
            title.textContent = text;
            title.style.top = (marked[i].getBoundingClientRect().top + window.scrollY) + 'px';
            title.style.left = gap + 'px';
            title.style.width = width + 'px';
            titles.appendChild(title);
        }
        titles.style.height = html.scrollHeight + 'px';
        titles.offsetHeight;
        titles.classList.add('show');
    }

    function scheduleTitles(){
        if(!titlesFrame) titlesFrame = requestAnimationFrame(showTitles);
    }

    function fadeTitles(){
        cancelAnimationFrame(titlesFrame);
        titlesFrame = 0;
        if(titles) titles.classList.add('fading');
    }

    function removeTitles(){
        cancelAnimationFrame(titlesFrame);
        titlesFrame = 0;
        if(titles) titles.remove();
        titles = null;
    }

    ////////////////////////////////////////////////////////////////////////
    //
    // Measurements
    //
    ////////////////////////////////////////////////////////////////////////

    function windowSize(){
        var visual = window.visualViewport;
        return visual ? { width: visual.width, height: visual.height } : { width: html.clientWidth, height: html.clientHeight };
    }

    function measurePage(){
        var rect = body.getBoundingClientRect();
        page.top = rect.top + window.scrollY;
        page.left = rect.left + window.scrollX;
        page.width = getComputedStyle(body).width;
        page.offsetWidth = body.offsetWidth;
        page.below = html.scrollHeight - page.top - body.offsetHeight;
        page.windowWidth = html.clientWidth;
    }

    // The document's height with the page in the flow
    function pageHeight(){
        return page.top + body.offsetHeight + page.below;
    }

    function mapScale(){
        return Math.min(1, settings.zoom);
    }

    // The whole document scaled, from its top, centered by origin_X
    function mapZoom(){
        var scale = mapScale();
        return {
            scale: scale,
            x: (html.clientWidth - page.offsetWidth * scale) * settings.origin_X / 100 - page.left,
            y: page.top * scale - page.top
        };
    }

    function clampScroll(scroll_Y, document_height){
        return Math.min(Math.max(scroll_Y, 0), Math.max(0, document_height - windowSize().height));
    }

    // How far down the <body> a point on screen is
    function bodyPointAt(screen_Y){
        var top = page.top + spring.now.y - (layout === 'flight' ? 0 : window.scrollY);
        return (screen_Y - top) / spring.now.scale;
    }

    function atNativeScale(){
        return !window.visualViewport || Math.abs(window.visualViewport.scale - 1) < 0.01;
    }

    function distanceBetween(a, b){
        var dx = a.x - b.x;
        var dy = a.y - b.y;
        return Math.sqrt(dx * dx + dy * dy);
    }

    ////////////////////////////////////////////////////////////////////////
    //
    // Layouts
    //
    ////////////////////////////////////////////////////////////////////////

    // The transform follows the new corner, so the <body> stays in place on screen
    function setLayout(next, document_height){
        if(layout === 'page' && next === 'flight') spring.now = { scale: 1, x: -window.scrollX, y: -window.scrollY };
        if(layout === 'map' && next === 'flight'){
            spring.now.x -= window.scrollX;
            spring.now.y -= window.scrollY;
        }
        layout = next;
        var on = next !== 'page';
        body.style.position = !on ? '' : next === 'flight' ? 'fixed' : 'absolute';
        body.style.top = on ? '0' : '';
        body.style.left = on ? '0' : '';
        body.style.width = on ? page.width : '';
        html.style.height = on ? Math.ceil(document_height) + 'px' : '';
        // Scroll anchoring would nudge the map when the page under it changes
        html.style.overflowAnchor = on ? 'none' : '';
        return html.scrollHeight;
    }

    ////////////////////////////////////////////////////////////////////////
    //
    // Fixed elements
    //
    ////////////////////////////////////////////////////////////////////////

    // A transform on the <body> breaks position: fixed
    // See: https://www.achrafkassioui.com/blog/position-fixed-and-css-transforms/
    function fadeFixedElements(out){
        if(!settings.fade_fixed) return;
        if(!out){
            fades.forEach(function(fade){
                if(fade.playbackRate > 0) fade.reverse();
            });
            return;
        }
        var faded = [];
        var elements = Array.prototype.slice.call(body.querySelectorAll('*'));
        if(button) elements.push(button);
        elements.forEach(function(element){
            var style = getComputedStyle(element);
            if(style.position !== 'fixed' || style.display === 'none') return;
            if(faded.some(function(parent){ return parent.contains(element); })) return;
            faded.push(element);
            var fading = fades.filter(function(fade){ return fade.effect.target === element; })[0];
            if(fading){
                if(fading.playbackRate < 0) fading.reverse();
                return;
            }
            var fade = element.animate([{ opacity: 0 }], { duration: settings.overlay_transition * 1000, easing: 'ease', fill: 'forwards' });
            fade.onfinish = function(){
                if(fade.playbackRate > 0) return;
                fade.cancel();
                fades.splice(fades.indexOf(fade), 1);
            };
            fades.push(fade);
        });
    }

    function removeFades(){
        fades.forEach(function(fade){ fade.cancel(); });
        fades = [];
    }

    ////////////////////////////////////////////////////////////////////////
    //
    // Zoom spring
    //
    ////////////////////////////////////////////////////////////////////////

    function transformOf(state){
        return 'translate(' + state.x + 'px, ' + state.y + 'px) scale(' + state.scale + ')';
    }

    function render(){
        body.style.willChange = 'transform';
        body.style.transformOrigin = '0 0';
        body.style.transition = 'none';
        body.style.transform = transformOf(spring.now);
    }

    // Critically damped spring
    function springAt(time){
        var rate = Math.sqrt(settings.stiffness);
        var decay = Math.exp(-rate * time);
        var state = { now: {}, speed: {} };
        for(var key in spring.now){
            var offset = spring.now[key] - spring.target[key];
            var pull = spring.speed[key] + rate * offset;
            state.now[key] = spring.target[key] + (offset + pull * time) * decay;
            state.speed[key] = (spring.speed[key] - rate * pull * time) * decay;
        }
        return state;
    }

    function resting(state){
        var size = Math.max(page.offsetWidth, windowSize().height);
        for(var key in state.now){
            var pixels = key === 'scale' ? size : 1;
            if(Math.abs(state.now[key] - spring.target[key]) * pixels > 0.25 || Math.abs(state.speed[key]) * pixels > 5) return false;
        }
        return true;
    }

    // The spring's path, played by the browser at 60 points a second
    function fly(target){
        stopSpring();
        spring.target = copy(target);
        var path = [];
        var state = { now: spring.now, speed: spring.speed };
        if(settings.stiffness > 0){
            for(var time = 0; !resting(state) && time < 5; time += 1 / 60){
                state = springAt(time);
                path.push(state.now);
            }
        }
        if(path.length < 2) return land();
        path[path.length - 1] = copy(spring.target);
        body.style.willChange = 'transform';
        body.style.transformOrigin = '0 0';
        body.style.transition = 'none';
        body.style.transform = transformOf(spring.target);
        var zoom = body.animate(path.map(function(point){ return { transform: transformOf(point) }; }), { duration: (path.length - 1) / 60 * 1000, easing: 'linear' });
        spring.animations = [zoom];
        spring.started = zoom;
        zoom.onfinish = function(){
            if(spring.started === zoom) land();
        };
    }

    function sync(){
        if(!spring.animations.length) return;
        var state = springAt((spring.started.currentTime || 0) / 1000);
        spring.now = state.now;
        spring.speed = state.speed;
        stopSpring();
        render();
    }

    function stopSpring(){
        spring.animations.forEach(function(animation){ animation.cancel(); });
        spring.animations = [];
        spring.started = null;
    }

    function copy(state){
        var copied = {};
        for(var key in state) copied[key] = state[key];
        return copied;
    }

    // At rest. A scroll by hand during the flight goes back into the scroll position, so nothing moves
    function land(){
        stopSpring();
        spring.speed = { scale: 0, x: 0, y: 0 };
        if(scaled){
            var map_scroll = map.y - spring.target.y;
            spring.now = copy(map);
            setLayout('map', html.scrollHeight);
            window.scrollTo(window.scrollX, map_scroll);
            render();
            showTitles();
        }else{
            var page_scroll = -spring.target.y;
            setLayout('page');
            spring.now = { scale: 1, x: 0, y: 0 };
            body.style.transform = '';
            body.style.transition = '';
            body.style.transformOrigin = '';
            body.style.willChange = '';
            window.scrollTo(window.scrollX, page_scroll);
            hideOverlay();
            removeTitles();
            fadeFixedElements(false);
            away = false;
            if(settings.callback_end) settings.callback_end();
        }
    }

    ////////////////////////////////////////////////////////////////////////
    //
    // Birdview methods
    //
    ////////////////////////////////////////////////////////////////////////

    birdview.toggle = function(){
        !scaled ? enterBirdview() : exitBirdview();
    };

    // The point in the middle of the window stays there while the page shrinks around it
    function enterBirdview(){
        if(scaled) return;
        sync();
        if(layout === 'page') measurePage();
        var middle = windowSize().height / 2;
        var point = bodyPointAt(middle);
        scaled = true;
        turned_on_at = performance.now();
        map = mapZoom();
        var height = setLayout('flight', pageHeight() * map.scale);
        window.scrollTo(window.scrollX, clampScroll(page.top + map.y + map.scale * point - middle, height));
        holdFocus(true);
        showOverlay();
        fadeFixedElements(true);
        fly({ scale: map.scale, x: map.x, y: map.y - window.scrollY });
        watch();
        if(!away){
            away = true;
            if(settings.callback_start) settings.callback_start();
        }
    }

    // The point at screen_Y stays under it while the page grows around it. Without one, the middle of the window
    function exitBirdview(screen_Y){
        if(!scaled) return;
        sync();
        var anchor = screen_Y === undefined ? windowSize().height / 2 : screen_Y;
        var point = bodyPointAt(anchor);
        scaled = false;
        holdFocus(false);
        unwatch();
        fadeTitles();
        fadeOverlay();
        var height = setLayout('flight', pageHeight());
        window.scrollTo(window.scrollX, clampScroll(page.top + point - anchor, height));
        fly({ scale: 1, x: -window.scrollX, y: -window.scrollY });
    }

    function holdFocus(on){
        if(on && !settings.overlay) return;
        body.inert = on;
    }

    ////////////////////////////////////////////////////////////////////////
    //
    // Changes while on
    //
    ////////////////////////////////////////////////////////////////////////

    var mapped_for = null;

    function sizes(){
        return [html.clientWidth, body.offsetHeight, windowSize().height].join();
    }

    function watch(){
        mapped_for = sizes();
        watcher = new ResizeObserver(remap);
        watcher.observe(body);
        window.addEventListener('resize', remap, false);
        if(window.visualViewport) window.visualViewport.addEventListener('resize', remap, false);
    }

    function unwatch(){
        if(watcher) watcher.disconnect();
        watcher = null;
        window.removeEventListener('resize', remap, false);
        if(window.visualViewport) window.visualViewport.removeEventListener('resize', remap, false);
    }

    // The map follows a new window width or page height, around the point in the middle
    function remap(){
        if(layout !== 'map' || sizes() === mapped_for) return;
        mapped_for = sizes();
        var middle = windowSize().height / 2;
        var point = bodyPointAt(middle);
        if(html.clientWidth !== page.windowWidth){
            page.width = (parseFloat(page.width) + html.clientWidth - page.windowWidth) + 'px';
            page.offsetWidth += html.clientWidth - page.windowWidth;
            page.windowWidth = html.clientWidth;
            body.style.width = page.width;
            spring.now = map = mapZoom();
            render();
        }
        var height = pageHeight() * map.scale;
        html.style.height = Math.ceil(height) + 'px';
        window.scrollTo(window.scrollX, clampScroll(page.top + map.y + map.scale * point - middle, height));
        scheduleTitles();
    }

    ////////////////////////////////////////////////////////////////////////
    //
    // Events
    //
    ////////////////////////////////////////////////////////////////////////

    function onOverlayControl(target){
        return !!(overlay && overlay.contains(target) && target.closest('h1, a, button'));
    }

    function eventHandler(e){
        if(e.type === 'keydown'){
            var modifiers = e.ctrlKey || e.shiftKey || e.altKey || e.metaKey;
            var typing = e.target.closest && e.target.closest('input:not([type=button]), textarea, select, [contenteditable]');
            if(e.keyCode == settings.shortcut && !modifiers && !e.repeat && !typing){
                birdview.toggle();
            }else if(e.key === 'Escape' && scaled){
                exitBirdview();
            }
        }

        // The click that turned Birdview on doesn't dive
        if(e.type === 'click' && e.timeStamp < turned_on_at) return;

        if(e.type === 'click'){
            if(e.target.closest('.birdview_toggle')){
                birdview.toggle();
            }else if(scaled && !onOverlayControl(e.target)){
                exitBirdview(e.clientY);
            }
        }

        if(e.type === 'touchstart'){
            touch.moved = false;
            touch.began = e.timeStamp;
            // Inspired by reveal.js https://github.com/hakimel/reveal.js
            touch.startX = e.touches[0].clientX;
            touch.startY = e.touches[0].clientY;
            touch.count = e.touches.length;
            touch.pinch = null;
            touch.zoomed = !atNativeScale();
            if(e.touches.length === 2){
                touch.startSpan = distanceBetween({
                    x: e.touches[1].clientX,
                    y: e.touches[1].clientY
                },{
                    x: touch.startX,
                    y: touch.startY
                });
            }
        }

        // Tap: dive, and cancel the click that follows
        if(e.type === 'touchend' && scaled && touch.began >= turned_on_at && !touch.moved && touch.count === 1 && e.changedTouches.length === 1){
            if(!onOverlayControl(e.target) && !e.target.closest('.birdview_toggle')){
                e.preventDefault();
                exitBirdview(touch.startY);
            }
        }

        if(e.type === 'touchmove'){
            touch.moved = true;
            if(touch.zoomed || !atNativeScale()) return;

            // Pinch in turns on, pinch out dives. Direction is set after 4px
            if(e.touches.length === 2 && touch.count === 2){
                var currentSpan = distanceBetween({
                    x: e.touches[1].clientX,
                    y: e.touches[1].clientY
                },{
                    x: e.touches[0].clientX,
                    y: e.touches[0].clientY
                });
                var change = currentSpan - touch.startSpan;
                if(!touch.pinch && Math.abs(change) > 4) touch.pinch = change < 0 ? 'in' : 'out';
                if(touch.pinch === 'in'){
                    e.preventDefault();
                    if(change < -30) enterBirdview();
                }else if(touch.pinch === 'out' && scaled){
                    e.preventDefault();
                    if(change > 30) exitBirdview((e.touches[0].clientY + e.touches[1].clientY) * 0.5);
                }
            }
        }
    }

    ////////////////////////////////////////////////////////////////////////
    //
    // Initialize
    //
    ////////////////////////////////////////////////////////////////////////

    function extend(defaults, options){
        var extended = {};
        var prop;
        for(prop in defaults){
            if(Object.prototype.hasOwnProperty.call(defaults, prop)) extended[prop] = defaults[prop];
        }
        for(prop in options){
            if(Object.prototype.hasOwnProperty.call(options, prop)) extended[prop] = options[prop];
        }
        return extended;
    }

    birdview.init = function(options){
        if(!supports) return console.log('Birdview is not supported on this browser');
        birdview.destroy();
        settings = extend(defaults, options || {});
        if(settings.button) createButton();
        if(settings.overlay) createOverlay();

        if(settings.touch){
            document.addEventListener('touchstart', eventHandler, false);
            document.addEventListener('touchmove', eventHandler, {passive: false, capture: false});
            document.addEventListener('touchend', eventHandler, {passive: false, capture: false});
        }

        document.addEventListener('keydown', eventHandler, false);
        document.addEventListener('click', eventHandler, false);
    };

    ////////////////////////////////////////////////////////////////////////
    //
    // Destroy
    //
    ////////////////////////////////////////////////////////////////////////

    birdview.destroy = function(){
        if(!settings) return;
        unwatch();
        stopSpring();
        scaled = false;
        away = false;
        body.inert = false;
        setLayout('page');
        body.style.transform = '';
        body.style.transformOrigin = '';
        body.style.willChange = '';
        removeFades();
        removeInterface();

        if(settings.touch){
            document.removeEventListener('touchstart', eventHandler, false);
            document.removeEventListener('touchmove', eventHandler, {passive: false, capture: false});
            document.removeEventListener('touchend', eventHandler, {passive: false, capture: false});
        }

        document.removeEventListener('keydown', eventHandler, false);
        document.removeEventListener('click', eventHandler, false);

        settings = null;
    };

    return birdview;
});
