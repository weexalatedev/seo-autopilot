<?php
/**
 * Plugin Name: WeExalate SEO Pilot — Rank Math REST meta
 * Description: Lets the SEO Pilot read and write Rank Math's title, description and focus keyword
 *              through the WordPress REST API. Rank Math does not expose these fields to /wp/v2 on its own,
 *              so without this file meta approvals fail their verification step.
 * Version:     1.0.0
 *
 * Install: upload to wp-content/mu-plugins/ (create the folder if needed). Must-use plugins load
 * automatically and cannot be switched off by accident. Remove the file to undo.
 * Access: only users who can edit the post (the scoped Editor user) can read or change these fields.
 */

if (!defined('ABSPATH')) {
    exit;
}

add_action('init', function () {
    $keys = array('rank_math_title', 'rank_math_description', 'rank_math_focus_keyword');
    foreach (array('post', 'page') as $post_type) {
        foreach ($keys as $key) {
            register_post_meta($post_type, $key, array(
                'type'              => 'string',
                'single'            => true,
                'show_in_rest'      => true,
                'sanitize_callback' => 'sanitize_text_field',
                'auth_callback'     => function ($allowed, $meta_key, $post_id) {
                    return current_user_can('edit_post', $post_id);
                },
            ));
        }
    }
});
