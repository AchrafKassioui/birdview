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
    // The <body> has two layouts:
    //   page    in the flow, as the page is
    //   map     absolute while zooming and on, so the document is as tall as the scaled page
    // Never fixed: Safari would tint its toolbars with it, and keep that tint after
    // <html> has the class birdview_on from turning on until back at full size.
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

    // Where the page was before turning on, and where the map started. Exiting from an unmoved map goes back there
    var origin = { page: 0, map: 0 };

    // The <body>'s transform, from its place in the page
    var spring = {
        now: { scale: 1, x: 0, y: 0 },
        speed: { scale: 0, x: 0, y: 0 },
        target: { scale: 1, x: 0, y: 0 },
        animations: [],
        frame: 0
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

    // Hold the zoom's first point until it is drawn. Safari starts the clock before drawing it and skips the start on long pages. Costs 2 frames everywhere
    var wait_first_frame = true;

    var supports = 'ResizeObserver' in window && 'closest' in Element.prototype;

    ////////////////////////////////////////////////////////////////////////
    //
    // Default settings
    //
    ////////////////////////////////////////////////////////////////////////

    var defaults = {
        shortcut: 90,             // key that toggles Birdview, 90 is Z
        button: true,             // show the Zoom Out button
        button_text: 'Zoom Out',  // text of the button
        adaptive_button: true,    // light button over dark content
        overlay: true,            // show the overlay and its controls
        overlay_transition: 0.3,  // overlay fade, in seconds
        margin: 8,                // space around the overlay, in pixels
        stiffness: 300,           // zoom spring: higher is faster, 0 turns the animation off
        origin_X: 50,             // map position: 0 left, 50 center, 100 right
        zoom: 0.20,               // smallest map scale: lower shows more of the page
        titles: true,             // titles beside the map, from data-birdview-title
        fade_fixed: true,         // fade out fixed elements while on
        jump_buttons: true,       // buttons to the page's top and end
        callback_start: null,     // called when Birdview turns on
        callback_end: null,       // called when the page is back at full size
        touch: true               // pinch and tap gestures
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

    // Adaptive button: light or dark theme depending on the background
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

    // Only in the page while on. Safari tints its toolbars with fixed elements at the window's edges
    function showOverlay(){
        if(!settings.overlay) return;
        if(!overlay){
            overlay = document.createElement('div');
            overlay.id = 'birdview_auto_generated_overlay';
            overlay.style.setProperty('--birdview-fade', settings.overlay_transition + 's');
            overlay.style.setProperty('--birdview-margin', settings.margin + 'px');
            html.appendChild(overlay);
            overlay.offsetHeight;
        }
        overlay.classList.toggle('birdview_on_dark', darkPage());
        overlay.classList.remove('fading');
        overlay.classList.add('show', 'held');
        overlay.replaceChildren();

        var header = document.createElement('div');
        header.className = 'birdview_header';

        // Away from Home only
        if(location.pathname != '/'){
            var crumbs = document.createElement('div');
            crumbs.className = 'birdview_crumbs';
            var home = document.createElement('a');
            home.href = '/';
            home.innerText = 'Home';
            crumbs.appendChild(home);
            crumbs.appendChild(document.createTextNode('/'));
            var here = document.createElement('a');
            here.href = window.location.href;
            here.innerText = document.title;
            crumbs.appendChild(here);
            header.appendChild(crumbs);
        }

        var close = document.createElement('button');
        close.type = 'button';
        close.innerText = 'X';
        close.classList.add('birdview_toggle');
        header.appendChild(close);
        overlay.appendChild(header);

        // Until the shortcut or a pinch is used once. A mouse or trackpad means a keyboard is likely, so the shortcut wins on hybrid devices
        var hint = '';
        if(learned()){
            // Nothing to teach
        }else if(matchMedia('(any-hover: hover) and (any-pointer: fine)').matches){
            hint = String.fromCharCode(settings.shortcut) + ' to toggle';
        }else if(settings.touch && matchMedia('(any-pointer: coarse)').matches){
            hint = 'Pinch to toggle';
        }
        if(hint){
            var help = document.createElement('span');
            help.innerText = hint;
            overlay.appendChild(help);
        }

        showEdges();
    }

    // Storage can be blocked, then the hint always shows
    function learned(){
        try{ return localStorage.getItem('birdview_learned') === '1'; }catch(error){ return false; }
    }

    function learn(){
        try{ localStorage.setItem('birdview_learned', '1'); }catch(error){}
    }

    function fadeOverlay(){
        if(!overlay) return;
        overlay.replaceChildren();
        overlay.classList.add('fading');
    }

    function hideOverlay(){
        if(overlay) overlay.remove();
        overlay = null;
    }

    // The window's color, around the map
    function darkPage(){
        var colors = [getComputedStyle(html).backgroundColor, getComputedStyle(body).backgroundColor];
        for(var i = 0; i < colors.length; i++){
            var dark = isDark(colors[i]);
            if(dark !== null) return dark;
        }
        return false;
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
    // Top and end buttons
    //
    ////////////////////////////////////////////////////////////////////////

    // Beside the map's right edge, at the overlay's top and bottom. Hidden when the whole page fits
    function showEdges(){
        if(settings.jump_buttons){
            ['top', 'end'].forEach(function(where){
                var jump = document.createElement('button');
                jump.type = 'button';
                jump.className = 'birdview_jump birdview_jump_' + where;
                jump.setAttribute('data-birdview-edge', where);
                jump.setAttribute('aria-label', where === 'top' ? 'Top of the page' : 'End of the page');
                overlay.appendChild(jump);
            });
        }
        placeEdges();
    }

    function placeEdges(){
        if(!overlay || !map) return;
        var width = page.offsetWidth * map.scale;
        var right = (html.clientWidth - width) * settings.origin_X / 100 + width - settings.margin;
        overlay.style.setProperty('--birdview-map-right', right + 'px');
        overlay.style.setProperty('--birdview-map-left', (right - width) + 'px');
        overlay.classList.toggle('birdview_fits', map.scale > settings.zoom);
    }

    function jumpTo(where){
        exitBirdview(undefined, where === 'top' ? 0 : Infinity);
    }

    ////////////////////////////////////////////////////////////////////////
    //
    // Section titles
    //
    ////////////////////////////////////////////////////////////////////////

    var titlesFrame = 0;

    // At rest on the map
    function showTitles(){
        titlesFrame = 0;
        if(scaled && layout === 'map') flyTitles([]);
    }

    // Placed for where the zoom ends, then moved along its path, so they come and go with the map's left edge.
    // Measured before the zoom starts, with the <body> at spring.now.
    // In flight, only the titles that cross the window: one layer each. The rest appear when it lands
    function flyTitles(path){
        var flights = [];
        if(!settings.titles || layout !== 'map') return flights;
        if(!titles){
            titles = document.createElement('div');
            titles.id = 'birdview_auto_generated_titles';
            titles.setAttribute('aria-hidden', 'true');
            html.appendChild(titles);
        }
        titles.replaceChildren();
        titles.classList.toggle('birdview_on_dark', darkPage());
        // From inside the overlay to 8px from the map's left edge
        var gap = settings.margin + 12;
        var width = page.left + map.x - 8 - gap;
        if(width < 24) return flights;
        var now = spring.now;
        var end = path.length ? spring.target : now;
        var frame = body.getBoundingClientRect();
        var left = frame.left + window.scrollX + end.x - now.x - 8 - width;
        var top = frame.top + window.scrollY + end.y - now.y;
        var first = path[0];
        var last = path[path.length - 1];
        var view_top = window.scrollY - 100;
        var view_bottom = window.scrollY + windowSize().height + 100;
        var marked = body.querySelectorAll('[data-birdview-title]');
        for(var i = 0; i < marked.length; i++){
            var text = marked[i].getAttribute('data-birdview-title');
            if(!text || !marked[i].getClientRects().length) continue;
            // Down the <body>, unscaled
            var down = (marked[i].getBoundingClientRect().top - frame.top) / now.scale;
            if(path.length > 1){
                var from = top + first.y - end.y + first.scale * down;
                var to = top + last.y - end.y + last.scale * down;
                if(Math.max(from, to) < view_top || Math.min(from, to) > view_bottom) continue;
            }
            var title = document.createElement('div');
            title.className = 'birdview_title';
            title.textContent = text;
            title.style.top = (top + end.scale * down) + 'px';
            title.style.left = left + 'px';
            title.style.width = width + 'px';
            titles.appendChild(title);
            if(path.length < 2) continue;
            var keyframes = path.map(function(point){
                return { transform: 'translate(' + (point.x - end.x) + 'px, ' + (point.y - end.y + (point.scale - end.scale) * down) + 'px)' };
            });
            flights.push(title.animate(keyframes, { duration: (path.length - 1) / 60 * 1000, easing: 'linear' }));
        }
        // The document's height once the zoom ends, set by setLayout
        titles.style.height = html.style.height;
        return flights;
    }

    function scheduleTitles(){
        if(!titlesFrame) titlesFrame = requestAnimationFrame(showTitles);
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

    // Map ends stop at the overlay's edges
    function edge(){
        return settings.overlay ? settings.margin : 0;
    }

    // A short page zooms out less: just enough to fit inside the overlay
    function mapScale(){
        var fit = (windowSize().height - edge() * 2) / pageHeight();
        return Math.min(1, Math.max(settings.zoom, fit));
    }

    // Centered in the window when shorter
    function mapZoom(){
        var scale = mapScale();
        return {
            scale: scale,
            x: (html.clientWidth - page.offsetWidth * scale) * settings.origin_X / 100 - page.left,
            y: page.top * scale - page.top + Math.max(edge(), (windowSize().height - pageHeight() * scale) / 2)
        };
    }

    // The document's height on the map
    function mapHeight(){
        return Math.max(pageHeight() * map.scale + edge() * 2, windowSize().height);
    }

    // Whole pixels, so the page doesn't shift by a fraction when it lands
    function clampScroll(scroll_Y, document_height){
        return Math.round(Math.min(Math.max(scroll_Y, 0), Math.max(0, document_height - windowSize().height)));
    }

    // How far down the <body> a point on screen is
    function bodyPointAt(screen_Y){
        var top = page.top + spring.now.y - window.scrollY;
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

    // Absolute at the <body>'s own place, so nothing moves
    function setLayout(next, document_height){
        layout = next;
        var on = next === 'map';
        body.style.position = on ? 'absolute' : '';
        body.style.top = on ? '0' : '';
        body.style.left = on ? '0' : '';
        body.style.width = on ? page.width : '';
        html.style.height = on ? Math.ceil(document_height) + 'px' : '';
        // Scroll anchoring would nudge the map when the page under it changes
        html.style.overflowAnchor = on ? 'none' : '';
        // The document's height once the zoom ends
        return Math.ceil(document_height);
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
        var follow = flyTitles(path);
        body.style.transformOrigin = '0 0';
        body.style.transition = 'none';
        body.style.transform = transformOf(spring.target);
        var zoom = body.animate(path.map(function(point){ return { transform: transformOf(point) }; }), { duration: (path.length - 1) / 60 * 1000, easing: 'linear' });
        spring.animations = [zoom].concat(follow);
        spring.started = zoom;
        zoom.onfinish = function(){
            if(spring.started === zoom) land();
        };
        // See wait_first_frame
        if(!wait_first_frame) return releaseOverlay();
        var together = spring.animations.slice();
        together.forEach(function(animation){ animation.pause(); });
        spring.frame = requestAnimationFrame(function(){
            spring.frame = requestAnimationFrame(function(){
                spring.frame = 0;
                if(spring.started !== zoom) return;
                together.forEach(function(animation){ animation.play(); });
                releaseOverlay();
            });
        });
    }

    // The overlay fades in once the zoom moves
    function releaseOverlay(){
        if(overlay) overlay.classList.remove('held');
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
        cancelAnimationFrame(spring.frame);
        spring.frame = 0;
        spring.animations.forEach(function(animation){ animation.cancel(); });
        spring.animations = [];
        spring.started = null;
    }

    function copy(state){
        var copied = {};
        for(var key in state) copied[key] = state[key];
        return copied;
    }

    // At rest
    function land(){
        stopSpring();
        spring.speed = { scale: 0, x: 0, y: 0 };
        spring.now = copy(spring.target);
        releaseOverlay();
        if(scaled){
            render();
            showTitles();
        }else{
            setLayout('page');
            body.style.transform = '';
            body.style.transition = '';
            body.style.transformOrigin = '';
            hideOverlay();
            removeTitles();
            fadeFixedElements(false);
            away = false;
            html.classList.remove('birdview_on');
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
        origin.page = window.scrollY;
        var middle = windowSize().height / 2;
        var point = bodyPointAt(middle);
        scaled = true;
        turned_on_at = performance.now();
        map = mapZoom();
        var height = setLayout('map', mapHeight());
        scrollAndHold(clampScroll(page.top + map.y + map.scale * point - middle, height));
        origin.map = window.scrollY;
        holdFocus(true);
        showOverlay();
        fadeFixedElements(true);
        fly(map);
        watch();
        if(!away){
            away = true;
            html.classList.add('birdview_on');
            if(settings.callback_start) settings.callback_start();
        }
    }

    // The point at screen_Y stays under it while the page grows around it.
    // Without one: back where the page was if the map didn't move, else the middle of the window.
    // scroll_Y lands at that scroll instead
    function exitBirdview(screen_Y, scroll_Y){
        if(!scaled) return;
        sync();
        var anchor = screen_Y === undefined ? windowSize().height / 2 : screen_Y;
        var point = bodyPointAt(anchor);
        scaled = false;
        holdFocus(false);
        unwatch();
        fadeOverlay();
        var unmoved = screen_Y === undefined && Math.abs(window.scrollY - origin.map) < 1;
        var height = setLayout('map', pageHeight());
        if(scroll_Y !== undefined) scrollAndHold(clampScroll(scroll_Y, height));
        else scrollAndHold(unmoved ? origin.page : clampScroll(page.top + point - anchor, height));
        fly({ scale: 1, x: 0, y: 0 });
    }

    // Scrolls to where the zoom ends, and moves the <body> by as much, so it stays in place on screen
    function scrollAndHold(scroll_Y){
        var before = window.scrollY;
        window.scrollTo(window.scrollX, scroll_Y);
        spring.now.y += window.scrollY - before;
        render();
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

    // Not the window's height: Safari's toolbars change it while scrolling
    function sizes(){
        return [html.clientWidth, body.offsetHeight].join();
    }

    function watch(){
        mapped_for = sizes();
        watcher = new ResizeObserver(remap);
        watcher.observe(body);
        window.addEventListener('resize', remap, false);
    }

    function unwatch(){
        if(watcher) watcher.disconnect();
        watcher = null;
        window.removeEventListener('resize', remap, false);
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
        }
        spring.now = map = mapZoom();
        render();
        var height = mapHeight();
        html.style.height = Math.ceil(height) + 'px';
        window.scrollTo(window.scrollX, clampScroll(page.top + map.y + map.scale * point - middle, height));
        placeEdges();
        scheduleTitles();
    }

    ////////////////////////////////////////////////////////////////////////
    //
    // Events
    //
    ////////////////////////////////////////////////////////////////////////

    function onOverlayControl(target){
        return !!(overlay && overlay.contains(target) && target.closest('a, button'));
    }

    function eventHandler(e){
        if(e.type === 'keydown'){
            var modifiers = e.ctrlKey || e.shiftKey || e.altKey || e.metaKey;
            var typing = e.target.closest && e.target.closest('input:not([type=button]), textarea, select, [contenteditable]');
            if(e.keyCode == settings.shortcut && !modifiers && !e.repeat && !typing){
                learn();
                birdview.toggle();
            }else if(e.key === 'Escape' && scaled){
                exitBirdview();
            }
        }

        // The click that turned Birdview on doesn't dive
        if(e.type === 'click' && e.timeStamp < turned_on_at) return;

        if(e.type === 'click'){
            var zone = e.target.closest && e.target.closest('[data-birdview-edge]');
            if(e.target.closest('.birdview_toggle')){
                birdview.toggle();
            }else if(zone && scaled){
                jumpTo(zone.getAttribute('data-birdview-edge'));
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
            if(!onOverlayControl(e.target) && !e.target.closest('.birdview_toggle, [data-birdview-edge]')){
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
                    if(change < -30 && !scaled){
                        learn();
                        enterBirdview();
                    }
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
        html.classList.remove('birdview_on');
        body.inert = false;
        setLayout('page');
        body.style.transform = '';
        body.style.transformOrigin = '';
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
